"""Session data logger and CSV exporter for measured sensor telemetry."""

from __future__ import annotations

import csv
import io
from collections import deque
from typing import Any

from app.schema import TelemetryFrame

CSV_COLUMNS = [
    "seq",
    "timestamp_ms",
    "monotonic_s",
    "data_source",
    "data_origin",
    "system_status",
    "gap_detected",
    "speed_kmh",
    "rpm",
    "distance_m",
    "engine_state",
    "teng_raw_peak_v",
    "teng_raw_rms_v",
    "teng_cond_v",
    "teng_cond_a",
    "teng_cond_power_w",
    "teng_cond_energy_j",
    "susp_raw_peak_v",
    "susp_raw_rms_v",
    "susp_cond_v",
    "susp_cond_a",
    "susp_cond_power_w",
    "susp_cond_energy_j",
    "eng_raw_peak_v",
    "eng_raw_rms_v",
    "eng_cond_v",
    "eng_cond_a",
    "eng_cond_power_w",
    "eng_cond_energy_j",
    "total_cond_power_w",
    "total_cond_energy_j",
    "supercap_v",
    "supercap_a",
    "supercap_c_f",
    "supercap_stored_energy_j",
    "battery_v",
    "battery_a",
    "battery_temp_c",
    "battery_soc_pct",
    "battery_soc_source",
    "chassis_accel_ms2",
    "chassis_amp_mm",
    "chassis_freq_hz",
    "chassis_intensity",
    "susp_disp_mm",
    "susp_vel_ms",
    "susp_state",
    "eng_accel_ms2",
    "eng_freq_hz",
    "eng_temp_c",
    "eng_harv_disp_mm",
]


def _fmt(val: Any) -> str:
    return "" if val is None else str(val)


def frame_to_row(frame: TelemetryFrame) -> dict[str, Any]:
    return {
        "seq": frame.seq,
        "timestamp_ms": frame.timestamp_ms,
        "monotonic_s": frame.monotonic_s,
        "data_source": frame.data_source,
        "data_origin": frame.data_origin,
        "system_status": frame.system_status,
        "gap_detected": frame.gap_detected,
        "speed_kmh": frame.vehicle.speed_kmh,
        "rpm": frame.vehicle.rpm,
        "distance_m": frame.vehicle.distance_m,
        "engine_state": frame.vehicle.engine_state,
        "teng_raw_peak_v": frame.harvesters.teng.raw.peak_voltage_v,
        "teng_raw_rms_v": frame.harvesters.teng.raw.rms_voltage_v,
        "teng_cond_v": frame.harvesters.teng.conditioned.voltage_v,
        "teng_cond_a": frame.harvesters.teng.conditioned.current_a,
        "teng_cond_power_w": frame.harvesters.teng.conditioned.power_w,
        "teng_cond_energy_j": frame.harvesters.teng.conditioned.energy_j,
        "susp_raw_peak_v": frame.harvesters.suspension.raw.peak_voltage_v,
        "susp_raw_rms_v": frame.harvesters.suspension.raw.rms_voltage_v,
        "susp_cond_v": frame.harvesters.suspension.conditioned.voltage_v,
        "susp_cond_a": frame.harvesters.suspension.conditioned.current_a,
        "susp_cond_power_w": frame.harvesters.suspension.conditioned.power_w,
        "susp_cond_energy_j": frame.harvesters.suspension.conditioned.energy_j,
        "eng_raw_peak_v": frame.harvesters.engine.raw.peak_voltage_v,
        "eng_raw_rms_v": frame.harvesters.engine.raw.rms_voltage_v,
        "eng_cond_v": frame.harvesters.engine.conditioned.voltage_v,
        "eng_cond_a": frame.harvesters.engine.conditioned.current_a,
        "eng_cond_power_w": frame.harvesters.engine.conditioned.power_w,
        "eng_cond_energy_j": frame.harvesters.engine.conditioned.energy_j,
        "total_cond_power_w": frame.totals.conditioned_power_w,
        "total_cond_energy_j": frame.totals.conditioned_energy_j,
        "supercap_v": frame.storage.supercapacitor.voltage_v,
        "supercap_a": frame.storage.supercapacitor.current_a,
        "supercap_c_f": frame.storage.supercapacitor.capacitance_f,
        "supercap_stored_energy_j": frame.storage.supercapacitor.stored_energy_j,
        "battery_v": frame.storage.battery.voltage_v,
        "battery_a": frame.storage.battery.current_a,
        "battery_temp_c": frame.storage.battery.temperature_c,
        "battery_soc_pct": frame.storage.battery.soc_pct,
        "battery_soc_source": frame.storage.battery.soc_source,
        "chassis_accel_ms2": frame.mechanical.chassis.acceleration_ms2,
        "chassis_amp_mm": frame.mechanical.chassis.amplitude_mm,
        "chassis_freq_hz": frame.mechanical.chassis.frequency_hz,
        "chassis_intensity": frame.mechanical.chassis.intensity_label,
        "susp_disp_mm": frame.mechanical.suspension.displacement_mm,
        "susp_vel_ms": frame.mechanical.suspension.velocity_ms,
        "susp_state": frame.mechanical.suspension.state,
        "eng_accel_ms2": frame.mechanical.engine.acceleration_ms2,
        "eng_freq_hz": frame.mechanical.engine.frequency_hz,
        "eng_temp_c": frame.mechanical.engine.temperature_c,
        "eng_harv_disp_mm": frame.mechanical.engine.harvester_displacement_mm,
    }


class SessionLogger:
    """In-memory ring buffer for logged real-sensor telemetry frames with CSV export."""

    def __init__(self, max_rows: int = 20000) -> None:
        self._max_rows = max_rows
        self._rows: deque[dict[str, Any]] = deque(maxlen=max_rows)
        self.logging_enabled: bool = True

    def record(self, frame: TelemetryFrame) -> None:
        if not self.logging_enabled:
            return
        # Do not pollute exported hardware CSV logs with unconnected standby zeros
        if frame.data_origin == "standby_zero":
            return
        self._rows.append(frame_to_row(frame))

    def clear(self) -> None:
        self._rows.clear()

    @property
    def row_count(self) -> int:
        return len(self._rows)

    def export_csv(self) -> str:
        buf = io.StringIO()
        writer = csv.DictWriter(buf, fieldnames=CSV_COLUMNS, extrasaction="ignore")
        buf.write(
            "# Smart Vehicle Mechanical Energy Harvesting System - Hardware Telemetry Log\n"
            "# Sign convention: +I/+P = charging storage / sourcing into bus; -I/-P = discharging storage\n"
            "# Totals use conditioned outputs only. Empty cells = unavailable (N/A).\n"
            "# Live measured rows are tagged data_origin=measured; prototype simulation rows are\n"
            "# tagged data_origin=simulated (standby zero frames are not logged).\n"
        )
        writer.writeheader()
        for row in self._rows:
            writer.writerow({k: _fmt(row.get(k)) for k in CSV_COLUMNS})
        return buf.getvalue()
