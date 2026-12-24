"""CSV replay telemetry source matching the session logger export schema."""

from __future__ import annotations

import csv
import io
import time
from pathlib import Path
from typing import Any, Optional

from app.schema import (
    BatteryTelemetry,
    ChassisKinematics,
    ConditionedChannelMetrics,
    DataOriginType,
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
)
from app.sources.base import TelemetrySource


def _opt_float(row: dict[str, str], key: str) -> Optional[float]:
    val = row.get(key)
    if val is None or val.strip() == "":
        return None
    try:
        return float(val)
    except ValueError:
        return None


def _opt_str(row: dict[str, str], key: str) -> Optional[str]:
    val = row.get(key)
    if val is None or val.strip() == "":
        return None
    return val.strip()


def load_csv_rows(csv_text: str) -> list[dict[str, str]]:
    """Parse CSV text ignoring leading '#' comment metadata lines."""
    lines = [ln for ln in csv_text.splitlines() if ln.strip() and not ln.lstrip().startswith("#")]
    if not lines:
        return []
    reader = csv.DictReader(io.StringIO("\n".join(lines)))
    return list(reader)


class CsvReplaySource(TelemetrySource):
    """Replays logged measured telemetry CSV rows through TelemetrySource."""

    source_type = "csv_replay"
    data_origin: DataOriginType = "replayed_measured"

    def __init__(
        self,
        csv_path: Path,
        capacitance_f: float = 10.0,
        loop: bool = True,
    ) -> None:
        self._path = Path(csv_path)
        self._capacitance_f = capacitance_f
        self._loop = loop
        text = self._path.read_text(encoding="utf-8")
        self._rows = load_csv_rows(text)
        if not self._rows:
            raise ValueError(f"CSV file contains no telemetry rows: {csv_path}")

        self._cursor = 0
        self._seq = 0
        self._running = False
        self._last_mono_offset = 0.0

    def start(self) -> None:
        self._running = True

    def stop(self) -> None:
        self._running = False

    def reset(self) -> None:
        self._cursor = 0
        self._seq = 0
        self._last_mono_offset = 0.0

    def configure(self, **kwargs: Any) -> None:
        if "capacitance_f" in kwargs and kwargs["capacitance_f"]:
            self._capacitance_f = float(kwargs["capacitance_f"])

    def read_frame(self) -> Optional[TelemetryFrame]:
        if not self._running or not self._rows:
            return None
        if self._cursor >= len(self._rows):
            if self._loop:
                self._cursor = 0
                self._last_mono_offset += 0.1
            else:
                return None

        row = self._rows[self._cursor]
        self._cursor += 1
        orig_mono = _opt_float(row, "monotonic_s")
        mono_s = (orig_mono + self._last_mono_offset) if orig_mono is not None else (self._seq * 0.1)

        teng_cv = _opt_float(row, "teng_cond_v")
        teng_ci = _opt_float(row, "teng_cond_a")
        susp_cv = _opt_float(row, "susp_cond_v")
        susp_ci = _opt_float(row, "susp_cond_a")
        eng_cv = _opt_float(row, "eng_cond_v")
        eng_ci = _opt_float(row, "eng_cond_a")

        frame = TelemetryFrame(
            seq=self._seq,
            timestamp_ms=time.time() * 1000.0,
            monotonic_s=mono_s,
            data_source="csv_replay",
            data_origin="replayed_measured",
            connected=True,
            running=True,
            vehicle=VehicleTelemetry(
                speed_kmh=_opt_float(row, "speed_kmh"),
                rpm=_opt_float(row, "rpm"),
                distance_m=_opt_float(row, "distance_m"),
                engine_state=(_opt_str(row, "engine_state") or "unknown"),  # type: ignore[arg-type]
            ),
            harvesters=HarvestersGroup(
                teng=HarvesterTelemetry(
                    id="teng",
                    label="Chassis DIV-TENG",
                    harvester_type="DIV-TENG",
                    raw=RawHarvesterMetrics(
                        peak_voltage_v=_opt_float(row, "teng_raw_peak_v"),
                        rms_voltage_v=_opt_float(row, "teng_raw_rms_v"),
                    ),
                    conditioned=ConditionedChannelMetrics(
                        voltage_v=teng_cv,
                        current_a=teng_ci,
                        active=(teng_ci is not None and teng_ci > 0.0005),
                    ),
                    sensor_ok=(teng_cv is not None or _opt_float(row, "teng_raw_peak_v") is not None),
                ),
                suspension=HarvesterTelemetry(
                    id="suspension",
                    label="Suspension Linear EM",
                    harvester_type="Linear EM",
                    raw=RawHarvesterMetrics(
                        peak_voltage_v=_opt_float(row, "susp_raw_peak_v"),
                        rms_voltage_v=_opt_float(row, "susp_raw_rms_v"),
                    ),
                    conditioned=ConditionedChannelMetrics(
                        voltage_v=susp_cv,
                        current_a=susp_ci,
                        active=(susp_ci is not None and susp_ci > 0.001),
                    ),
                    sensor_ok=(susp_cv is not None or _opt_float(row, "susp_raw_peak_v") is not None),
                ),
                engine=HarvesterTelemetry(
                    id="engine",
                    label="Engine Spring-Mass EM",
                    harvester_type="Spring-Mass EM",
                    raw=RawHarvesterMetrics(
                        peak_voltage_v=_opt_float(row, "eng_raw_peak_v"),
                        rms_voltage_v=_opt_float(row, "eng_raw_rms_v"),
                    ),
                    conditioned=ConditionedChannelMetrics(
                        voltage_v=eng_cv,
                        current_a=eng_ci,
                        active=(eng_ci is not None and eng_ci > 0.001),
                    ),
                    sensor_ok=(eng_cv is not None or _opt_float(row, "eng_raw_peak_v") is not None),
                ),
            ),
            storage=StorageGroup(
                supercapacitor=SupercapacitorTelemetry(
                    voltage_v=_opt_float(row, "supercap_v"),
                    current_a=_opt_float(row, "supercap_a"),
                    capacitance_f=self._capacitance_f,
                ),
                battery=BatteryTelemetry(
                    voltage_v=_opt_float(row, "battery_v"),
                    current_a=_opt_float(row, "battery_a"),
                    temperature_c=_opt_float(row, "battery_temp_c"),
                    soc_pct=_opt_float(row, "battery_soc_pct"),
                    soc_source=_opt_str(row, "battery_soc_source"),
                ),
            ),
            mechanical=MechanicalGroup(
                chassis=ChassisKinematics(
                    acceleration_ms2=_opt_float(row, "chassis_accel_ms2"),
                    amplitude_mm=_opt_float(row, "chassis_amp_mm"),
                    frequency_hz=_opt_float(row, "chassis_freq_hz"),
                    intensity_label=_opt_str(row, "chassis_intensity"),  # type: ignore[arg-type]
                ),
                suspension=SuspensionKinematics(
                    displacement_mm=_opt_float(row, "susp_disp_mm"),
                    velocity_ms=_opt_float(row, "susp_vel_ms"),
                    state=(_opt_str(row, "susp_state") or "unknown"),  # type: ignore[arg-type]
                ),
                engine=EngineKinematics(
                    acceleration_ms2=_opt_float(row, "eng_accel_ms2"),
                    frequency_hz=_opt_float(row, "eng_freq_hz"),
                    temperature_c=_opt_float(row, "eng_temp_c"),
                    harvester_displacement_mm=_opt_float(row, "eng_harv_disp_mm"),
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
            "csv_file": self._path.name,
            "progress": f"{self._cursor}/{len(self._rows)}",
            "loop": self._loop,
        }
