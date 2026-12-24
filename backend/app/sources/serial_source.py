"""Serial NDJSON hardware input source using pyserial.

Reads newline-delimited JSON lines from a real microcontroller/DAQ (e.g. ESP32/Arduino)
conforming to the documented telemetry schema.

- When NO serial hardware sensor is connected/streaming yet, `build_standby_zero_frame`
  emits explicit zero values tagged `data_origin="standby_zero"` and `connected=False`.
- Once real NDJSON frames arrive from hardware (`data_origin="measured"`), omitted fields
  stay None (rendered as "N/A") — never invented as 0.
"""

from __future__ import annotations

import json
import math
import threading
import time
from collections import deque
from typing import Any, Optional

import serial
import serial.tools.list_ports

from app.schema import (
    BatteryTelemetry,
    ChassisKinematics,
    ConditionedChannelMetrics,
    EngineKinematics,
    HarvestersGroup,
    HarvesterTelemetry,
    MechanicalGroup,
    RawHarvesterMetrics,
    StorageGroup,
    SupercapacitorTelemetry,
    SuspensionKinematics,
    TelemetryFrame,
    TotalsGroup,
    VehicleTelemetry,
    WaveformBlock,
)
from app.sources.base import TelemetrySource


def list_serial_ports() -> list[str]:
    """Return available serial port device names on this machine."""
    try:
        return [p.device for p in serial.tools.list_ports.comports()]
    except Exception:
        return []


def _peak_rms(samples: list[float]) -> tuple[Optional[float], Optional[float]]:
    if not samples:
        return None, None
    peak = max(abs(x) for x in samples)
    rms = math.sqrt(sum(x * x for x in samples) / len(samples))
    return round(peak, 4), round(rms, 4)


def build_standby_zero_frame(
    seq: int,
    monotonic_s: float,
    capacitance_f: float,
    sample_rates_hz: Optional[dict[str, float]] = None,
) -> TelemetryFrame:
    """Explicit zero-baseline frame while awaiting real hardware sensor connection.

    No simulation, no randomness, no invented sensor dynamics.
    """
    now_ms = time.time() * 1000.0
    rates = sample_rates_hz or {"teng": 2000.0, "suspension": 500.0, "engine": 1000.0}

    def _zero_harvester(ch_id: str, label: str, htype: str, default_fs: float) -> HarvesterTelemetry:
        fs = float(rates.get(ch_id, default_fs))
        return HarvesterTelemetry(
            id=ch_id,  # type: ignore[arg-type]
            label=label,
            harvester_type=htype,
            raw=RawHarvesterMetrics(
                peak_voltage_v=0.0,
                rms_voltage_v=0.0,
                peak_current_a=0.0,
                waveform=WaveformBlock(
                    t0_ms=now_ms,
                    sample_rate_hz=fs,
                    unit="V",
                    kind="raw",
                    samples=[0.0],
                ),
            ),
            conditioned=ConditionedChannelMetrics(
                voltage_v=0.0,
                current_a=0.0,
                power_w=0.0,
                energy_j=0.0,
                active=False,
            ),
            sensor_ok=False,
        )

    return TelemetryFrame(
        seq=seq,
        timestamp_ms=round(now_ms, 2),
        monotonic_s=round(monotonic_s, 5),
        data_source="serial",
        data_origin="standby_zero",
        connected=False,
        running=True,
        system_status="disconnected",
        vehicle=VehicleTelemetry(
            speed_kmh=0.0,
            rpm=0.0,
            distance_m=0.0,
            engine_state="off",
        ),
        harvesters=HarvestersGroup(
            teng=_zero_harvester("teng", "Chassis DIV-TENG", "DIV-TENG", 2000.0),
            suspension=_zero_harvester("suspension", "Suspension Linear EM", "Linear EM", 500.0),
            engine=_zero_harvester("engine", "Engine Spring-Mass EM", "Spring-Mass EM", 1000.0),
        ),
        storage=StorageGroup(
            supercapacitor=SupercapacitorTelemetry(
                voltage_v=0.0,
                current_a=0.0,
                capacitance_f=capacitance_f,
                stored_energy_j=0.0,
                power_w=0.0,
            ),
            battery=BatteryTelemetry(
                voltage_v=0.0,
                current_a=0.0,
                temperature_c=0.0,
                soc_pct=0.0,
                soc_source="standby_zero",
                power_w=0.0,
            ),
        ),
        mechanical=MechanicalGroup(
            chassis=ChassisKinematics(
                acceleration_ms2=0.0,
                amplitude_mm=0.0,
                frequency_hz=0.0,
                intensity_label="none",
            ),
            suspension=SuspensionKinematics(
                displacement_mm=0.0,
                velocity_ms=0.0,
                state="neutral",
            ),
            engine=EngineKinematics(
                acceleration_ms2=0.0,
                frequency_hz=0.0,
                temperature_c=0.0,
                harvester_displacement_mm=0.0,
            ),
        ),
        totals=TotalsGroup(conditioned_power_w=0.0, conditioned_energy_j=0.0),
        active_alarms=[],
    )


def parse_serial_ndjson_line(
    line: str,
    seq: int,
    capacitance_f: float,
    monotonic_s: float,
) -> TelemetryFrame:
    """Parse one NDJSON line from real hardware into a TelemetryFrame.

    Missing fields remain None (rendered as N/A — never invented as 0).
    """
    raw_obj = json.loads(line)
    if not isinstance(raw_obj, dict):
        raise ValueError("NDJSON line must be a JSON object")

    now_ms = float(raw_obj.get("timestamp_ms") or time.time() * 1000.0)
    mono_s = float(raw_obj["monotonic_s"]) if raw_obj.get("monotonic_s") is not None else monotonic_s

    def _build_waveform(blk: Any, default_t0: float, default_fs: float) -> Optional[WaveformBlock]:
        if not isinstance(blk, dict):
            return None
        samples = blk.get("samples")
        if not isinstance(samples, list) or len(samples) == 0:
            return None
        return WaveformBlock(
            t0_ms=float(blk.get("t0_ms") or default_t0),
            sample_rate_hz=float(blk.get("sample_rate_hz") or default_fs),
            unit=blk.get("unit") or "V",
            kind=blk.get("kind") or "raw",
            samples=[float(x) for x in samples],
        )

    def _build_harvester(ch_id: str, label: str, htype: str, default_fs: float) -> HarvesterTelemetry:
        harv_dict = (raw_obj.get("harvesters") or {}).get(ch_id) or {}
        raw_d = harv_dict.get("raw") or {}
        cond_d = harv_dict.get("conditioned") or {}
        wf = _build_waveform(raw_d.get("waveform"), now_ms, default_fs)
        pk, rms = _peak_rms(wf.samples) if wf else (None, None)
        peak_v = raw_d.get("peak_voltage_v") if raw_d.get("peak_voltage_v") is not None else pk
        rms_v = raw_d.get("rms_voltage_v") if raw_d.get("rms_voltage_v") is not None else rms
        cond_v = cond_d.get("voltage_v")
        cond_i = cond_d.get("current_a")
        sensor_ok = bool(harv_dict.get("sensor_ok", True)) and (
            wf is not None or peak_v is not None or cond_v is not None or cond_i is not None
        )
        active = cond_d.get("active")
        if active is None and peak_v is not None:
            active = abs(float(peak_v)) > 0.5
        return HarvesterTelemetry(
            id=ch_id,  # type: ignore[arg-type]
            label=label,
            harvester_type=htype,
            raw=RawHarvesterMetrics(
                peak_voltage_v=float(peak_v) if peak_v is not None else None,
                rms_voltage_v=float(rms_v) if rms_v is not None else None,
                peak_current_a=float(raw_d["peak_current_a"]) if raw_d.get("peak_current_a") is not None else None,
                waveform=wf,
            ),
            conditioned=ConditionedChannelMetrics(
                voltage_v=float(cond_v) if cond_v is not None else None,
                current_a=float(cond_i) if cond_i is not None else None,
                power_w=None,
                energy_j=None,
                active=active,
            ),
            sensor_ok=sensor_ok,
        )

    veh = raw_obj.get("vehicle") or {}
    st = raw_obj.get("storage") or {}
    sc_d = st.get("supercapacitor") or {}
    bat_d = st.get("battery") or {}
    mech = raw_obj.get("mechanical") or {}
    ch_d = mech.get("chassis") or {}
    su_d = mech.get("suspension") or {}
    en_d = mech.get("engine") or {}

    return TelemetryFrame(
        seq=seq,
        timestamp_ms=now_ms,
        monotonic_s=mono_s,
        data_source="serial",
        data_origin="measured",
        connected=True,
        running=True,
        vehicle=VehicleTelemetry(
            speed_kmh=float(veh["speed_kmh"]) if veh.get("speed_kmh") is not None else None,
            rpm=float(veh["rpm"]) if veh.get("rpm") is not None else None,
            distance_m=float(veh["distance_m"]) if veh.get("distance_m") is not None else None,
            engine_state=veh.get("engine_state") or "unknown",
        ),
        harvesters=HarvestersGroup(
            teng=_build_harvester("teng", "Chassis DIV-TENG", "DIV-TENG", 2000.0),
            suspension=_build_harvester("suspension", "Suspension Linear EM", "Linear EM", 500.0),
            engine=_build_harvester("engine", "Engine Spring-Mass EM", "Spring-Mass EM", 1000.0),
        ),
        storage=StorageGroup(
            supercapacitor=SupercapacitorTelemetry(
                voltage_v=float(sc_d["voltage_v"]) if sc_d.get("voltage_v") is not None else None,
                current_a=float(sc_d["current_a"]) if sc_d.get("current_a") is not None else None,
                capacitance_f=capacitance_f,
            ),
            battery=BatteryTelemetry(
                voltage_v=float(bat_d["voltage_v"]) if bat_d.get("voltage_v") is not None else None,
                current_a=float(bat_d["current_a"]) if bat_d.get("current_a") is not None else None,
                temperature_c=float(bat_d["temperature_c"]) if bat_d.get("temperature_c") is not None else None,
                # Strictly preserve None (N/A) unless BMS/estimator explicitly supplies it
                soc_pct=float(bat_d["soc_pct"]) if bat_d.get("soc_pct") is not None else None,
                soc_source=bat_d.get("soc_source"),
            ),
        ),
        mechanical=MechanicalGroup(
            chassis=ChassisKinematics(
                acceleration_ms2=float(ch_d["acceleration_ms2"]) if ch_d.get("acceleration_ms2") is not None else None,
                amplitude_mm=float(ch_d["amplitude_mm"]) if ch_d.get("amplitude_mm") is not None else None,
                frequency_hz=float(ch_d["frequency_hz"]) if ch_d.get("frequency_hz") is not None else None,
                intensity_label=ch_d.get("intensity_label"),
            ),
            suspension=SuspensionKinematics(
                displacement_mm=float(su_d["displacement_mm"]) if su_d.get("displacement_mm") is not None else None,
                velocity_ms=float(su_d["velocity_ms"]) if su_d.get("velocity_ms") is not None else None,
                state=su_d.get("state") or "unknown",
            ),
            engine=EngineKinematics(
                acceleration_ms2=float(en_d["acceleration_ms2"]) if en_d.get("acceleration_ms2") is not None else None,
                frequency_hz=float(en_d["frequency_hz"]) if en_d.get("frequency_hz") is not None else None,
                temperature_c=float(en_d["temperature_c"]) if en_d.get("temperature_c") is not None else None,
                harvester_displacement_mm=float(en_d["harvester_displacement_mm"])
                if en_d.get("harvester_displacement_mm") is not None
                else None,
            ),
        ),
        totals=TotalsGroup(),
    )


class SerialSource(TelemetrySource):
    """Background-threaded pyserial NDJSON reader with explicit zero-standby before connection."""

    source_type = "serial"
    data_origin = "standby_zero"

    def __init__(
        self,
        port: str = "",
        baudrate: int = 115200,
        capacitance_f: float = 10.0,
        sample_rates_hz: Optional[dict[str, float]] = None,
    ) -> None:
        self._port = port.strip()
        self._baudrate = baudrate
        self._capacitance_f = capacitance_f
        self._sample_rates_hz = dict(sample_rates_hz or {"teng": 2000.0, "suspension": 500.0, "engine": 1000.0})
        self._serial: Optional[serial.Serial] = None
        self._queue: deque[TelemetryFrame] = deque(maxlen=200)
        self._thread: Optional[threading.Thread] = None
        self._stop_evt = threading.Event()
        self._seq = 0
        self._t0_mono = time.monotonic()
        self._parse_errors = 0
        self._last_error: Optional[str] = None if self._port else "No serial port selected — standby zero values"
        self._connected = False
        self._received_real_data = False
        self._last_data_mono: Optional[float] = None

    def start(self) -> None:
        if not self._port:
            self._connected = False
            self._received_real_data = False
            self.data_origin = "standby_zero"
            self._last_error = "No serial port selected — standby zero values"
            return
        if self._thread and self._thread.is_alive():
            return
        self._stop_evt.clear()
        self._t0_mono = time.monotonic()
        self._thread = threading.Thread(target=self._reader_loop, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_evt.set()
        if self._serial and self._serial.is_open:
            try:
                self._serial.close()
            except Exception:
                pass
        self._serial = None
        self._connected = False
        self._received_real_data = False
        self.data_origin = "standby_zero"

    def reset(self) -> None:
        self._queue.clear()
        self._seq = 0
        self._t0_mono = time.monotonic()
        self._parse_errors = 0

    def configure(self, **kwargs: Any) -> None:
        if "capacitance_f" in kwargs and kwargs["capacitance_f"]:
            self._capacitance_f = float(kwargs["capacitance_f"])
        if "sample_rates_hz" in kwargs and isinstance(kwargs["sample_rates_hz"], dict):
            for ch in ("teng", "suspension", "engine"):
                if ch in kwargs["sample_rates_hz"] and kwargs["sample_rates_hz"][ch]:
                    self._sample_rates_hz[ch] = float(kwargs["sample_rates_hz"][ch])

    def _reader_loop(self) -> None:
        while not self._stop_evt.is_set():
            try:
                if self._serial is None or not self._serial.is_open:
                    self._serial = serial.Serial(self._port, self._baudrate, timeout=1.0)
                    self._connected = True
                    self._last_error = None
                raw_line = self._serial.readline().decode("utf-8", errors="ignore").strip()
                if not raw_line:
                    continue
                mono_s = time.monotonic() - self._t0_mono
                frame = parse_serial_ndjson_line(raw_line, self._seq, self._capacitance_f, mono_s)
                self._seq += 1
                self._received_real_data = True
                self._last_data_mono = time.monotonic()
                self.data_origin = "measured"
                self._queue.append(frame)
            except serial.SerialException as e:
                self._connected = False
                self._received_real_data = False
                self.data_origin = "standby_zero"
                self._last_error = str(e)
                time.sleep(1.5)
            except Exception as e:
                self._parse_errors += 1
                self._last_error = f"Parse error: {e}"

    def read_frame(self) -> Optional[TelemetryFrame]:
        if self._queue:
            return self._queue.popleft()
        # No real hardware frame available yet -> emit explicit zero standby frame
        if not self._received_real_data or (
            self._last_data_mono is not None and (time.monotonic() - self._last_data_mono) > 2.5
        ):
            self.data_origin = "standby_zero"
            mono_s = time.monotonic() - self._t0_mono
            frame = build_standby_zero_frame(
                seq=self._seq,
                monotonic_s=mono_s,
                capacitance_f=self._capacitance_f,
                sample_rates_hz=self._sample_rates_hz,
            )
            self._seq += 1
            return frame
        return None

    def status(self) -> dict[str, Any]:
        return {
            "source_type": self.source_type,
            "data_origin": self.data_origin,
            "port": self._port,
            "baudrate": self._baudrate,
            "connected": self._connected,
            "receiving_data": self._received_real_data,
            "parse_errors": self._parse_errors,
            "error": self._last_error,
            "sample_rates_hz": dict(self._sample_rates_hz),
        }
