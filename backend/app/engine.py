"""Telemetry engine coordinating real sensor source, calculations, logging, and WebSocket broadcast."""

from __future__ import annotations

import asyncio
import json
from typing import Any, Optional, Set

from fastapi import WebSocket

from app.calculations import TelemetryCalculator
from app.config_loader import load_app_defaults
from app.logger import SessionLogger
from app.schema import TelemetryFrame, ThresholdConfig
from app.sources.base import TelemetrySource
from app.sources.serial_source import SerialSource
from app.sources.simulation_source import SimulationSource


class TelemetryEngine:
    """Single runtime coordinator for real hardware telemetry, math, logging, and streaming."""

    def __init__(self) -> None:
        self.defaults = load_app_defaults()
        self.stream_tick_hz = float(self.defaults.get("stream_tick_hz", 10.0))

        th_raw = dict(self.defaults.get("thresholds_not_validated", {}))
        self.thresholds = ThresholdConfig(validated=False, **th_raw)
        self.capacitance_f = float(self.defaults.get("supercap_capacitance_f", 10.0))
        self.sample_rates_hz: dict[str, float] = {
            k: float(v) for k, v in self.defaults.get("sample_rates_hz", {}).items()
        }
        self.serial_port: str = str(self.defaults.get("serial", {}).get("port", ""))
        self.serial_baudrate: int = int(self.defaults.get("serial", {}).get("baudrate", 115200))

        self.calculator = TelemetryCalculator(
            capacitance_f=self.capacitance_f,
            max_integration_dt_s=float(self.defaults.get("max_integration_dt_s", 0.5)),
            sensor_loss_timeout_s=float(self.defaults.get("sensor_loss_timeout_s", 2.0)),
            thresholds=self.thresholds,
        )
        self.logger = SessionLogger()
        # Slow-motion demo time factor for simulation (1.0 = real-time evolution).
        self.simulation_time_scale = max(
            0.01, float(self.defaults.get("simulation_time_scale", 0.1))
        )
        # Startup source defaults to the clearly-labelled prototype simulation for demos.
        # Set "startup_source": "serial" in app_defaults.json for hardware-first standby.
        startup_source = str(self.defaults.get("startup_source", "simulation")).lower()
        if startup_source == "simulation":
            self.source: TelemetrySource = SimulationSource(
                capacitance_f=self.capacitance_f,
                sample_rates_hz=self.sample_rates_hz,
                time_scale=self.simulation_time_scale,
            )
        else:
            self.source = SerialSource(
                port=self.serial_port,
                baudrate=self.serial_baudrate,
                capacitance_f=self.capacitance_f,
                sample_rates_hz=self.sample_rates_hz,
            )
        self.running = True
        self.latest_frame: Optional[TelemetryFrame] = None
        self.clients: Set[WebSocket] = set()
        self._task: Optional[asyncio.Task[None]] = None
        self._stop_event = asyncio.Event()

    async def start_loop(self) -> None:
        self._stop_event.clear()
        self.source.start()
        self._task = asyncio.create_task(self._run_loop())

    async def stop_loop(self) -> None:
        self._stop_event.set()
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        self.source.stop()

    async def _run_loop(self) -> None:
        interval_s = 1.0 / max(1.0, self.stream_tick_hz)

        while not self._stop_event.is_set():
            if self.running:
                frame = self.source.read_frame()
                if frame is not None:
                    frame.running = True
                    frame = self.calculator.process_frame(frame)
                    self.latest_frame = frame
                    self.logger.record(frame)
                    await self._broadcast(frame)
            await asyncio.sleep(interval_s)

    async def _broadcast(self, frame: TelemetryFrame) -> None:
        if not self.clients:
            return
        # Zero session peaks while in standby_zero so user sees 0 everywhere
        peaks = (
            {"teng": 0.0, "suspension": 0.0, "engine": 0.0}
            if frame.data_origin == "standby_zero"
            else self.calculator.session_peaks_v
        )
        payload = json.dumps(
            {
                "type": "telemetry",
                "frame": frame.model_dump(),
                "session_peaks_v": peaks,
                "log_rows": self.logger.row_count,
                "logging_enabled": self.logger.logging_enabled,
            }
        )
        dead: list[WebSocket] = []
        for ws in list(self.clients):
            try:
                await ws.send_text(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.clients.discard(ws)

    def start(self) -> None:
        self.running = True
        self.source.start()

    def pause(self) -> None:
        self.running = False

    def reset(self) -> None:
        self.source.reset()
        self.calculator.reset()
        self.logger.clear()
        self.latest_frame = None

    def update_settings(self, payload: dict[str, Any]) -> None:
        if "supercap_capacitance_f" in payload and payload["supercap_capacitance_f"] is not None:
            c = float(payload["supercap_capacitance_f"])
            if c > 0:
                self.capacitance_f = c
                self.calculator.update_settings(capacitance_f=c)
                self.source.configure(capacitance_f=c)

        if "sample_rates_hz" in payload and isinstance(payload["sample_rates_hz"], dict):
            for ch in ("teng", "suspension", "engine"):
                if ch in payload["sample_rates_hz"] and payload["sample_rates_hz"][ch] is not None:
                    self.sample_rates_hz[ch] = float(payload["sample_rates_hz"][ch])
            self.source.configure(sample_rates_hz=self.sample_rates_hz)

        if "thresholds" in payload and isinstance(payload["thresholds"], dict):
            merged = self.thresholds.model_dump()
            merged.update(payload["thresholds"])
            merged["validated"] = False
            self.thresholds = ThresholdConfig(**merged)
            self.calculator.update_settings(thresholds=self.thresholds)

        if "serial_port" in payload and payload["serial_port"] is not None:
            self.serial_port = str(payload["serial_port"])
        if "serial_baudrate" in payload and payload["serial_baudrate"] is not None:
            self.serial_baudrate = int(payload["serial_baudrate"])
        if "logging_enabled" in payload and payload["logging_enabled"] is not None:
            self.logger.logging_enabled = bool(payload["logging_enabled"])

    def switch_source(self, source: TelemetrySource) -> None:
        self.source.stop()
        self.source = source
        self.calculator.reset()
        self.logger.clear()
        self.latest_frame = None
        if self.running:
            self.source.start()

    def get_state(self) -> dict[str, Any]:
        is_standby = self.latest_frame is None or self.latest_frame.data_origin == "standby_zero"
        peaks = (
            {"teng": 0.0, "suspension": 0.0, "engine": 0.0}
            if is_standby
            else self.calculator.session_peaks_v
        )
        return {
            "running": self.running,
            "source": self.source.status(),
            "capacitance_f": self.capacitance_f,
            "sample_rates_hz": dict(self.sample_rates_hz),
            "serial": {
                "port": self.serial_port,
                "baudrate": self.serial_baudrate,
            },
            "thresholds": self.thresholds.model_dump(),
            "logging_enabled": self.logger.logging_enabled,
            "log_rows": self.logger.row_count,
            "session_peaks_v": peaks,
            "alarm_count": len(self.calculator.event_log),
            "latest_frame": self.latest_frame.model_dump() if self.latest_frame else None,
            "honesty": {
                "monitor_only": True,
                "protection_in_hardware": True,
                "thresholds_validated": False,
                "simulation_present": True,
                "simulation_active": self.source.source_type == "simulation",
            },
        }
