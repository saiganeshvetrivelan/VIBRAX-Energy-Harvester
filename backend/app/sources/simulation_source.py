"""Prototype demonstration simulation source (clearly labelled synthetic data).

Generates smooth, bounded synthetic telemetry so the HMI can be demonstrated
without hardware sensors attached. Every frame is tagged:

- ``data_source = "simulation"``
- ``data_origin = "simulated"``

so the dashboard and exported logs always distinguish simulated demo data
from measured hardware data (serial NDJSON or CSV replay).
"""

from __future__ import annotations

import math
import time
from typing import Any, Optional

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

DEFAULT_SAMPLE_RATES_HZ: dict[str, float] = {
    "teng": 2000.0,
    "suspension": 500.0,
    "engine": 1000.0,
}


def _r(value: float, digits: int = 4) -> float:
    return round(float(value), digits)


def _build_teng_waveform(t: float, sample_rate_hz: float, t0_ms: float) -> WaveformBlock:
    """Short bipolar damped pulse train preserving DIV-TENG impact pulse shape."""
    n_samples = 72
    amp = 48.0 + 16.0 * math.sin(0.43 * t) + 7.0 * math.sin(1.31 * t + 0.5)
    samples: list[float] = []
    for k in range(n_samples):
        x = k / max(1, n_samples - 1)
        phase = 2.0 * math.pi * 2.25 * x
        val = amp * math.exp(-2.2 * x) * (math.sin(phase) + 0.4 * math.sin(2.0 * phase + 0.5))
        samples.append(_r(val, 4))
    return WaveformBlock(
        t0_ms=t0_ms,
        sample_rate_hz=float(sample_rate_hz),
        unit="V",
        kind="raw",
        samples=samples,
    )


def _peak_rms(samples: list[float]) -> tuple[float, float]:
    peak = max(abs(s) for s in samples)
    rms = math.sqrt(sum(s * s for s in samples) / len(samples))
    return _r(peak, 4), _r(rms, 4)


class SimulationSource(TelemetrySource):
    """Deterministic-ish synthetic driving cycle for prototype demonstrations."""

    source_type = "simulation"
    data_origin = "simulated"

    def __init__(
        self,
        capacitance_f: float = 10.0,
        sample_rates_hz: Optional[dict[str, float]] = None,
        scenario: str = "prototype_demo",
        time_scale: float = 0.1,
    ) -> None:
        self._capacitance_f = float(capacitance_f)
        self._sample_rates_hz = dict(DEFAULT_SAMPLE_RATES_HZ)
        if sample_rates_hz:
            for ch in ("teng", "suspension", "engine"):
                if ch in sample_rates_hz and sample_rates_hz[ch]:
                    self._sample_rates_hz[ch] = float(sample_rates_hz[ch])
        self._scenario = scenario or "prototype_demo"
        # Slow-motion factor: <1 makes the demo driving cycle evolve slower so
        # changing values are easy to follow during a prototype walkthrough.
        self._time_scale = max(0.01, float(time_scale))
        self._running = False
        self._seq = 0
        self._elapsed_s = 0.0
        self._distance_m = 0.0
        self._last_read_mono: Optional[float] = None

    def start(self) -> None:
        self._running = True

    def stop(self) -> None:
        self._running = False

    def reset(self) -> None:
        self._seq = 0
        self._elapsed_s = 0.0
        self._distance_m = 0.0
        self._last_read_mono = None

    def configure(self, **kwargs: Any) -> None:
        if "capacitance_f" in kwargs and kwargs["capacitance_f"]:
            self._capacitance_f = float(kwargs["capacitance_f"])
        if "sample_rates_hz" in kwargs and isinstance(kwargs["sample_rates_hz"], dict):
            for ch in ("teng", "suspension", "engine"):
                if ch in kwargs["sample_rates_hz"] and kwargs["sample_rates_hz"][ch]:
                    self._sample_rates_hz[ch] = float(kwargs["sample_rates_hz"][ch])
        if "scenario" in kwargs and kwargs["scenario"]:
            self._scenario = str(kwargs["scenario"])
        if "time_scale" in kwargs and kwargs["time_scale"]:
            self._time_scale = max(0.01, float(kwargs["time_scale"]))

    def read_frame(self) -> Optional[TelemetryFrame]:
        if not self._running:
            return None

        now_mono = time.monotonic()
        if self._last_read_mono is None:
            dt = 0.1
        else:
            dt = min(0.25, max(0.0, now_mono - self._last_read_mono))
        self._last_read_mono = now_mono
        dt_sim = dt * self._time_scale
        self._elapsed_s += dt_sim
        t = self._elapsed_s

        now_ms = time.time() * 1000.0

        # Vehicle driving cycle
        speed_kmh = 48.0 + 9.0 * math.sin(0.13 * t) + 3.2 * math.sin(0.41 * t + 0.6)
        speed_kmh = max(0.0, speed_kmh)
        rpm = 940.0 + speed_kmh * 18.5 + 85.0 * math.sin(0.27 * t + 0.3)
        self._distance_m += (speed_kmh / 3.6) * dt_sim

        # Chassis vibration kinematics
        ch_accel = (
            1.9
            + 1.1 * math.sin(2.0 * math.pi * 1.7 * t)
            + 0.55 * math.sin(2.0 * math.pi * 4.3 * t + 0.8)
            + 0.35 * math.sin(2.0 * math.pi * 8.1 * t + 1.9)
        )
        ch_accel = max(0.2, ch_accel)
        ch_amp = max(0.1, 0.28 + 0.08 * ch_accel + 0.05 * math.sin(2.0 * math.pi * 2.9 * t + 0.5))
        ch_freq = 9.5 + 1.6 * math.sin(0.37 * t) + 0.7 * math.sin(1.13 * t)
        if ch_accel < 1.2:
            ch_intensity = "low"
        elif ch_accel < 2.4:
            ch_intensity = "moderate"
        elif ch_accel < 3.4:
            ch_intensity = "high"
        else:
            ch_intensity = "severe"

        # Suspension dynamics
        w_susp = 2.0 * math.pi * 1.15
        w_susp2 = 2.0 * math.pi * 2.4
        susp_disp = 17.0 * math.sin(w_susp * t) + 6.0 * math.sin(w_susp2 * t + 0.7)
        susp_vel = (
            17.0 * w_susp * math.cos(w_susp * t)
            + 6.0 * w_susp2 * math.cos(w_susp2 * t + 0.7)
        ) / 1000.0
        if susp_vel > 0.02:
            susp_state = "compression"
        elif susp_vel < -0.02:
            susp_state = "rebound"
        else:
            susp_state = "neutral"

        # Engine vibration kinematics
        eng_accel = (
            2.6
            + 0.85 * math.sin(2.0 * math.pi * 5.2 * t)
            + 0.45 * math.sin(2.0 * math.pi * 11.4 * t + 1.1)
            + 0.25 * math.sin(0.9 * t)
        )
        eng_freq = 28.0 + 3.2 * math.sin(0.29 * t) + 1.4 * math.sin(0.83 * t + 0.4)
        eng_temp = 86.5 + 2.2 * math.sin(0.047 * t) + 0.7 * math.sin(0.61 * t)
        eng_disp = 1.75 + 0.75 * math.sin(2.0 * math.pi * 4.8 * t + 0.2) + 0.3 * math.sin(
            2.0 * math.pi * 8.6 * t + 0.9
        )

        # Harvester 1: Chassis DIV-TENG
        teng_wf = _build_teng_waveform(t, self._sample_rates_hz["teng"], now_ms)
        teng_raw_peak, teng_raw_rms = _peak_rms(teng_wf.samples)
        teng_v = 4.15 + 0.65 * math.sin(0.29 * t) + 0.28 * math.sin(0.77 * t + 0.4)
        teng_i = (
            0.0115
            + 0.0055 * math.sin(0.33 * t + 0.8)
            + 0.0030 * math.sin(0.91 * t)
            + 0.0015 * abs(math.sin(1.7 * t))
        )

        # Harvester 2: Suspension linear EM
        susp_raw_peak = 15.0 + 4.0 * math.sin(0.31 * t) + 2.0 * math.sin(0.83 * t + 0.2)
        susp_raw_rms = susp_raw_peak * (0.36 + 0.03 * math.sin(0.67 * t))
        susp_raw_i = 0.85 + 0.25 * math.sin(0.27 * t)
        susp_v = 18.5 + 4.0 * math.sin(0.25 * t) + 1.4 * math.sin(0.71 * t + 0.5)
        susp_i = 0.58 + 0.30 * math.sin(0.29 * t + 0.3) + 0.12 * math.sin(0.89 * t)

        # Harvester 3: Engine spring-mass EM
        eng_raw_peak = 9.5 + 2.5 * math.sin(0.37 * t) + 1.2 * math.sin(1.03 * t + 0.6)
        eng_raw_rms = eng_raw_peak * 0.35
        eng_raw_i = 0.42 + 0.11 * math.sin(0.31 * t)
        eng_v = 11.4 + 2.4 * math.sin(0.33 * t) + 1.0 * math.sin(0.89 * t + 0.4)
        eng_i = 0.42 + 0.22 * math.sin(0.41 * t + 0.2) + 0.08 * math.sin(1.07 * t)

        # Managed storage stage
        sc_v = 9.7 + 1.6 * math.sin(0.081 * t) + 0.35 * math.sin(0.23 * t + 0.5)
        sc_i = 0.38 + 0.28 * math.sin(0.19 * t + 0.2) + 0.08 * math.sin(0.57 * t)
        bat_v = 12.85 + 0.22 * math.sin(0.091 * t) + 0.08 * math.sin(0.33 * t + 0.6)
        bat_i = 0.21 + 0.13 * math.sin(0.17 * t + 0.7) + 0.05 * math.sin(0.53 * t)
        bat_temp = 31.5 + 1.8 * math.sin(0.043 * t) + 0.5 * math.sin(0.59 * t)
        bat_soc = 74.0 + 7.0 * math.sin(0.031 * t) + 2.0 * math.sin(0.11 * t + 0.5)

        frame = TelemetryFrame(
            seq=self._seq,
            timestamp_ms=now_ms,
            monotonic_s=_r(t, 5),
            data_source="simulation",
            data_origin="simulated",
            connected=True,
            running=True,
            system_status="ok",
            vehicle=VehicleTelemetry(
                speed_kmh=_r(speed_kmh, 2),
                rpm=_r(rpm, 1),
                distance_m=_r(self._distance_m, 2),
                engine_state="running",
            ),
            harvesters=HarvestersGroup(
                teng=HarvesterTelemetry(
                    id="teng",
                    label="Chassis DIV-TENG",
                    harvester_type="DIV-TENG",
                    raw=RawHarvesterMetrics(
                        peak_voltage_v=teng_raw_peak,
                        rms_voltage_v=teng_raw_rms,
                        peak_current_a=None,
                        waveform=teng_wf,
                    ),
                    conditioned=ConditionedChannelMetrics(
                        voltage_v=_r(teng_v),
                        current_a=_r(teng_i, 5),
                        active=(teng_i > 0.0005),
                    ),
                    sensor_ok=True,
                ),
                suspension=HarvesterTelemetry(
                    id="suspension",
                    label="Suspension Linear EM",
                    harvester_type="Linear EM",
                    raw=RawHarvesterMetrics(
                        peak_voltage_v=_r(susp_raw_peak),
                        rms_voltage_v=_r(susp_raw_rms),
                        peak_current_a=_r(susp_raw_i),
                    ),
                    conditioned=ConditionedChannelMetrics(
                        voltage_v=_r(susp_v),
                        current_a=_r(susp_i),
                        active=(susp_i > 0.001),
                    ),
                    sensor_ok=True,
                ),
                engine=HarvesterTelemetry(
                    id="engine",
                    label="Engine Spring-Mass EM",
                    harvester_type="Spring-Mass EM",
                    raw=RawHarvesterMetrics(
                        peak_voltage_v=_r(eng_raw_peak),
                        rms_voltage_v=_r(eng_raw_rms),
                        peak_current_a=_r(eng_raw_i),
                    ),
                    conditioned=ConditionedChannelMetrics(
                        voltage_v=_r(eng_v),
                        current_a=_r(eng_i),
                        active=(eng_i > 0.001),
                    ),
                    sensor_ok=True,
                ),
            ),
            storage=StorageGroup(
                supercapacitor=SupercapacitorTelemetry(
                    voltage_v=_r(sc_v, 3),
                    current_a=_r(sc_i, 4),
                    capacitance_f=self._capacitance_f,
                ),
                battery=BatteryTelemetry(
                    voltage_v=_r(bat_v, 3),
                    current_a=_r(bat_i, 4),
                    temperature_c=_r(bat_temp, 2),
                    soc_pct=_r(bat_soc, 1),
                    soc_source="simulation_bms",
                ),
            ),
            mechanical=MechanicalGroup(
                chassis=ChassisKinematics(
                    acceleration_ms2=_r(ch_accel, 3),
                    amplitude_mm=_r(ch_amp, 3),
                    frequency_hz=_r(ch_freq, 2),
                    intensity_label=ch_intensity,
                ),
                suspension=SuspensionKinematics(
                    displacement_mm=_r(susp_disp, 2),
                    velocity_ms=_r(susp_vel, 4),
                    state=susp_state,
                ),
                engine=EngineKinematics(
                    acceleration_ms2=_r(eng_accel, 3),
                    frequency_hz=_r(eng_freq, 2),
                    temperature_c=_r(eng_temp, 2),
                    harvester_displacement_mm=_r(eng_disp, 3),
                ),
            ),
            totals=TotalsGroup(),
        )
        self._seq += 1
        return frame

    def status(self) -> dict[str, Any]:
        return {
            "source_type": self.source_type,
            "data_origin": self.data_origin,
            "scenario": self._scenario,
            "simulated": True,
            "connected": self._running,
            "time_scale": self._time_scale,
            "sample_rates_hz": dict(self._sample_rates_hz),
            "note": "Synthetic prototype demo data — not measured sensor data",
        }
