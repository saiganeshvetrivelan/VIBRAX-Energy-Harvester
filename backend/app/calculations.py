"""Single tested calculation and alarm-evaluation module for telemetry frames.

RULES ENFORCED:
1. P(t) = V(t) * I(t). Returns None if either V or I is missing (never invents 0).
2. E = sum(0.5 * (P_prev + P_curr) * dt) using actual frame timestamps.
   - Skips integration whenever dt <= 0, dt > max_integration_dt_s (data gap),
     or either P_prev / P_curr is None.
3. P_total = sum of the three CONDITIONED channel powers ONLY (never raw outputs).
   - Returns None if all three conditioned powers are missing.
4. Supercapacitor stored energy E_sc = 0.5 * C * V^2 with configurable C (F).
5. Sign convention:
   - + current / power: charging storage / sourcing power into bus.
   - - current / power: discharging storage.
6. Alarms use editable placeholder thresholds explicitly tagged threshold_validated=False.
"""

from __future__ import annotations

import uuid
from collections import deque
from dataclasses import dataclass
from typing import Optional

from app.schema import (
    AlarmCode,
    AlarmEvent,
    AlarmSeverity,
    ChannelName,
    TelemetryFrame,
    ThresholdConfig,
)


def compute_power_w(voltage_v: Optional[float], current_a: Optional[float]) -> Optional[float]:
    """Compute instantaneous electrical power P(t) = V(t) * I(t) in Watts."""
    if voltage_v is None or current_a is None:
        return None
    return voltage_v * current_a


def compute_supercap_energy_j(
    capacitance_f: float, voltage_v: Optional[float]
) -> Optional[float]:
    """Compute supercapacitor stored electrostatic energy E = 0.5 * C * V^2 (J)."""
    if voltage_v is None or capacitance_f <= 0:
        return None
    return 0.5 * capacitance_f * (voltage_v * voltage_v)


def integrate_energy_step_j(
    prev_energy_j: float,
    prev_power_w: Optional[float],
    curr_power_w: Optional[float],
    prev_timestamp_s: Optional[float],
    curr_timestamp_s: float,
    max_dt_s: float,
) -> tuple[float, bool]:
    """Integrate energy over one timestamp step using trapezoidal rule.

    Returns (updated_energy_j, gap_detected).
    Does NOT add energy across gaps (dt > max_dt_s), non-increasing timestamps,
    or missing power values.
    """
    if prev_timestamp_s is None:
        return prev_energy_j, False
    dt_s = curr_timestamp_s - prev_timestamp_s
    if dt_s <= 0.0:
        return prev_energy_j, False
    if dt_s > max_dt_s:
        return prev_energy_j, True
    if prev_power_w is None or curr_power_w is None:
        return prev_energy_j, False
    delta_j = 0.5 * (prev_power_w + curr_power_w) * dt_s
    return prev_energy_j + delta_j, False


def compute_total_conditioned_power_w(
    p_teng_w: Optional[float],
    p_suspension_w: Optional[float],
    p_engine_w: Optional[float],
) -> Optional[float]:
    """Sum the three conditioned channel powers ONLY. Returns None if all are None."""
    valid = [p for p in (p_teng_w, p_suspension_w, p_engine_w) if p is not None]
    if not valid:
        return None
    return sum(valid)


@dataclass
class _ChannelIntegratorState:
    energy_j: float = 0.0
    prev_power_w: Optional[float] = None
    prev_timestamp_s: Optional[float] = None
    peak_voltage_session_v: Optional[float] = None


class TelemetryCalculator:
    """Stateful calculator that enriches TelemetryFrames with P, E, E_sc, totals, and alarms."""

    def __init__(
        self,
        capacitance_f: float = 10.0,
        max_integration_dt_s: float = 0.5,
        sensor_loss_timeout_s: float = 2.0,
        thresholds: Optional[ThresholdConfig] = None,
        max_event_log: int = 500,
    ) -> None:
        self.capacitance_f = max(1e-6, float(capacitance_f))
        self.max_integration_dt_s = max(0.01, float(max_integration_dt_s))
        self.sensor_loss_timeout_s = max(0.1, float(sensor_loss_timeout_s))
        self.thresholds = thresholds or ThresholdConfig()
        self._max_event_log = max_event_log
        self.reset()

    def reset(self) -> None:
        self._channels: dict[str, _ChannelIntegratorState] = {
            "teng": _ChannelIntegratorState(),
            "suspension": _ChannelIntegratorState(),
            "engine": _ChannelIntegratorState(),
        }
        self._active_alarm_keys: dict[str, AlarmEvent] = {}
        self._event_log: deque[AlarmEvent] = deque(maxlen=self._max_event_log)
        self._last_frame_ts_s: Optional[float] = None
        self._last_valid_channel_ts_s: dict[str, Optional[float]] = {
            "teng": None,
            "suspension": None,
            "engine": None,
        }

    def update_settings(
        self,
        capacitance_f: Optional[float] = None,
        max_integration_dt_s: Optional[float] = None,
        sensor_loss_timeout_s: Optional[float] = None,
        thresholds: Optional[ThresholdConfig] = None,
    ) -> None:
        if capacitance_f is not None and capacitance_f > 0:
            self.capacitance_f = float(capacitance_f)
        if max_integration_dt_s is not None and max_integration_dt_s > 0:
            self.max_integration_dt_s = float(max_integration_dt_s)
        if sensor_loss_timeout_s is not None and sensor_loss_timeout_s > 0:
            self.sensor_loss_timeout_s = float(sensor_loss_timeout_s)
        if thresholds is not None:
            self.thresholds = thresholds

    @property
    def event_log(self) -> list[AlarmEvent]:
        return list(self._event_log)

    @property
    def session_peaks_v(self) -> dict[str, Optional[float]]:
        return {k: v.peak_voltage_session_v for k, v in self._channels.items()}

    def process_frame(self, frame: TelemetryFrame) -> TelemetryFrame:
        """Compute powers, energies, totals, and alarms for a frame in place and return it."""
        # Standby zero frame while awaiting real hardware sensor: keep every metric 0,
        # avoid spurious sensor-loss alarms before a sensor is even plugged in.
        if frame.data_origin == "standby_zero":
            frame.storage.supercapacitor.capacitance_f = self.capacitance_f
            frame.storage.supercapacitor.stored_energy_j = 0.0
            frame.storage.supercapacitor.power_w = 0.0
            frame.storage.battery.power_w = 0.0
            frame.totals.conditioned_power_w = 0.0
            frame.totals.conditioned_energy_j = 0.0
            frame.totals.power_basis = "conditioned_only"
            frame.gap_detected = False
            frame.active_alarms = []
            frame.system_status = "paused" if not frame.running else "disconnected"
            return frame

        ts_s = frame.monotonic_s
        any_gap = False

        if self._last_frame_ts_s is not None:
            if ts_s - self._last_frame_ts_s > self.max_integration_dt_s:
                any_gap = True
        self._last_frame_ts_s = ts_s

        cond_powers: dict[str, Optional[float]] = {}
        cond_energies: dict[str, Optional[float]] = {}

        for ch_name in ("teng", "suspension", "engine"):
            harv = getattr(frame.harvesters, ch_name)
            st = self._channels[ch_name]

            # Track session peak raw voltage if available
            if harv.raw.peak_voltage_v is not None:
                if (
                    st.peak_voltage_session_v is None
                    or abs(harv.raw.peak_voltage_v) > st.peak_voltage_session_v
                ):
                    st.peak_voltage_session_v = abs(harv.raw.peak_voltage_v)

            # Instantaneous conditioned power P(t) = V(t) * I(t)
            p_w = compute_power_w(harv.conditioned.voltage_v, harv.conditioned.current_a)
            harv.conditioned.power_w = round(p_w, 6) if p_w is not None else None

            # Integrate energy using actual timestamps, skipping gaps
            updated_e, ch_gap = integrate_energy_step_j(
                prev_energy_j=st.energy_j,
                prev_power_w=st.prev_power_w,
                curr_power_w=p_w,
                prev_timestamp_s=st.prev_timestamp_s,
                curr_timestamp_s=ts_s,
                max_dt_s=self.max_integration_dt_s,
            )
            if ch_gap:
                any_gap = True
            st.energy_j = updated_e
            st.prev_power_w = p_w
            st.prev_timestamp_s = ts_s

            # Report None only if channel has never had any valid power yet AND is currently None
            if p_w is not None or st.energy_j > 0.0:
                harv.conditioned.energy_j = round(st.energy_j, 6)
                self._last_valid_channel_ts_s[ch_name] = ts_s
            else:
                harv.conditioned.energy_j = None

            cond_powers[ch_name] = p_w
            cond_energies[ch_name] = harv.conditioned.energy_j

        # Totals (CONDITIONED outputs ONLY)
        total_p = compute_total_conditioned_power_w(
            cond_powers["teng"], cond_powers["suspension"], cond_powers["engine"]
        )
        frame.totals.conditioned_power_w = round(total_p, 6) if total_p is not None else None
        valid_e = [e for e in cond_energies.values() if e is not None]
        frame.totals.conditioned_energy_j = round(sum(valid_e), 6) if valid_e else None
        frame.totals.power_basis = "conditioned_only"

        # Storage calculations
        sc = frame.storage.supercapacitor
        sc.capacitance_f = self.capacitance_f
        sc_energy = compute_supercap_energy_j(self.capacitance_f, sc.voltage_v)
        sc.stored_energy_j = round(sc_energy, 5) if sc_energy is not None else None
        sc_power = compute_power_w(sc.voltage_v, sc.current_a)
        sc.power_w = round(sc_power, 6) if sc_power is not None else None

        bat = frame.storage.battery
        bat_power = compute_power_w(bat.voltage_v, bat.current_a)
        bat.power_w = round(bat_power, 6) if bat_power is not None else None

        frame.gap_detected = any_gap

        # Evaluate alarms
        active_alarms = self._evaluate_alarms(frame)
        frame.active_alarms = active_alarms

        # Derive system status (text-backed, not color-only)
        if not frame.connected:
            frame.system_status = "disconnected"
        elif not frame.running:
            frame.system_status = "paused"
        elif any(a.severity == "critical" for a in active_alarms):
            frame.system_status = "alarm"
        elif any(a.severity == "warning" for a in active_alarms):
            frame.system_status = "warning"
        else:
            frame.system_status = "ok"

        return frame

    def _evaluate_alarms(self, frame: TelemetryFrame) -> list[AlarmEvent]:
        th = self.thresholds
        ts_ms = frame.timestamp_ms
        ts_s = frame.monotonic_s
        triggered: dict[str, tuple[AlarmSeverity, AlarmCode, ChannelName, str, Optional[float], Optional[float], Optional[str]]] = {}

        def check_hi(
            key: str,
            val: Optional[float],
            limit: float,
            severity: AlarmSeverity,
            code: AlarmCode,
            channel: ChannelName,
            label: str,
            unit: str,
            use_abs: bool = False,
        ) -> None:
            if val is None:
                return
            cmp_val = abs(val) if use_abs else val
            if cmp_val > limit:
                triggered[key] = (
                    severity,
                    code,
                    channel,
                    f"{label} exceeded ({val:.2f} {unit} > {limit:.2f} {unit}, not validated)",
                    round(val, 4),
                    limit,
                    unit,
                )

        # Harvester checks
        h = frame.harvesters
        check_hi("teng_raw_ov", h.teng.raw.peak_voltage_v, th.teng_raw_overvoltage_v, "warning", "overvoltage", "teng", "DIV-TENG raw peak V", "V")
        check_hi("teng_cond_ov", h.teng.conditioned.voltage_v, th.teng_cond_overvoltage_v, "critical", "overvoltage", "teng", "DIV-TENG conditioned V", "V")
        check_hi("teng_cond_oc", h.teng.conditioned.current_a, th.teng_cond_overcurrent_a, "critical", "overcurrent", "teng", "DIV-TENG conditioned I", "A", use_abs=True)

        check_hi("susp_cond_ov", h.suspension.conditioned.voltage_v, th.suspension_cond_overvoltage_v, "critical", "overvoltage", "suspension", "Suspension conditioned V", "V")
        check_hi("susp_cond_oc", h.suspension.conditioned.current_a, th.suspension_cond_overcurrent_a, "critical", "overcurrent", "suspension", "Suspension conditioned I", "A", use_abs=True)

        check_hi("eng_cond_ov", h.engine.conditioned.voltage_v, th.engine_cond_overvoltage_v, "critical", "overvoltage", "engine", "Engine conditioned V", "V")
        check_hi("eng_cond_oc", h.engine.conditioned.current_a, th.engine_cond_overcurrent_a, "critical", "overcurrent", "engine", "Engine conditioned I", "A", use_abs=True)

        # Storage checks
        sc = frame.storage.supercapacitor
        check_hi("sc_ov", sc.voltage_v, th.supercap_overvoltage_v, "critical", "overvoltage", "supercap", "Supercapacitor V", "V")
        check_hi("sc_oc", sc.current_a, th.supercap_overcurrent_a, "warning", "overcurrent", "supercap", "Supercapacitor |I|", "A", use_abs=True)

        bat = frame.storage.battery
        check_hi("bat_ov", bat.voltage_v, th.battery_overvoltage_v, "critical", "overvoltage", "battery", "Battery V", "V")
        check_hi("bat_oc", bat.current_a, th.battery_overcurrent_a, "warning", "overcurrent", "battery", "Battery |I|", "A", use_abs=True)
        check_hi("bat_ht", bat.temperature_c, th.battery_high_temp_c, "critical", "high_temperature", "battery", "Battery temp", "°C")

        # Engine temperature check
        check_hi("eng_ht", frame.mechanical.engine.temperature_c, th.engine_high_temp_c, "critical", "high_temperature", "engine", "Engine temp", "°C")

        # Sensor loss checks
        for ch_name in ("teng", "suspension", "engine"):
            harv = getattr(h, ch_name)
            last_valid = self._last_valid_channel_ts_s[ch_name]
            missing_data = (
                harv.conditioned.voltage_v is None
                and harv.conditioned.current_a is None
                and harv.raw.peak_voltage_v is None
            )
            timed_out = (
                last_valid is not None
                and (ts_s - last_valid) > self.sensor_loss_timeout_s
                and missing_data
            )
            if not harv.sensor_ok or missing_data or timed_out:
                triggered[f"{ch_name}_sensor_loss"] = (
                    "warning",
                    "sensor_loss",
                    ch_name,
                    f"{harv.label}: sensor data missing or timed out",
                    None,
                    None,
                    None,
                )

        # Update active set and append transition events to log
        for key in list(self._active_alarm_keys.keys()):
            if key not in triggered:
                cleared = self._active_alarm_keys.pop(key)
                self._event_log.appendleft(
                    AlarmEvent(
                        id=str(uuid.uuid4())[:8],
                        timestamp_ms=ts_ms,
                        severity="info",
                        code=cleared.code,
                        channel=cleared.channel,
                        message=f"CLEARED: {cleared.message}",
                        value=cleared.value,
                        threshold=cleared.threshold,
                        unit=cleared.unit,
                        threshold_validated=self.thresholds.validated,
                        active=False,
                    )
                )

        for key, (severity, code, channel, msg, val, limit, unit) in triggered.items():
            if key not in self._active_alarm_keys:
                evt = AlarmEvent(
                    id=str(uuid.uuid4())[:8],
                    timestamp_ms=ts_ms,
                    severity=severity,
                    code=code,
                    channel=channel,
                    message=msg,
                    value=val,
                    threshold=limit,
                    unit=unit,
                    threshold_validated=self.thresholds.validated,
                    active=True,
                )
                self._active_alarm_keys[key] = evt
                self._event_log.appendleft(evt)
            else:
                # Update live reading without flooding event log
                prev = self._active_alarm_keys[key]
                self._active_alarm_keys[key] = prev.model_copy(
                    update={"value": val, "threshold": limit, "message": msg, "timestamp_ms": ts_ms}
                )

        return list(self._active_alarm_keys.values())
