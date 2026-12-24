"""Unit tests for the telemetry calculations and alarm evaluation module."""

from __future__ import annotations

import pytest

from app.calculations import (
    TelemetryCalculator,
    compute_power_w,
    compute_supercap_energy_j,
    compute_total_conditioned_power_w,
    integrate_energy_step_j,
)
from app.schema import (
    BatteryTelemetry,
    ConditionedChannelMetrics,
    HarvestersGroup,
    HarvesterTelemetry,
    MechanicalGroup,
    RawHarvesterMetrics,
    StorageGroup,
    SupercapacitorTelemetry,
    TelemetryFrame,
    ThresholdConfig,
    VehicleTelemetry,
)


def _make_frame(
    seq: int,
    monotonic_s: float,
    teng_v: float | None = 5.0,
    teng_i: float | None = 0.01,
    susp_v: float | None = 12.0,
    susp_i: float | None = 0.5,
    eng_v: float | None = 8.0,
    eng_i: float | None = 0.25,
    teng_raw_peak_v: float | None = 40.0,
    sc_v: float | None = 10.0,
    sc_i: float | None = 0.5,
    bat_v: float | None = 12.6,
    bat_i: float | None = 0.2,
    bat_temp_c: float | None = 30.0,
    bat_soc_pct: float | None = None,
    eng_temp_c: float | None = 85.0,
) -> TelemetryFrame:
    return TelemetryFrame(
        seq=seq,
        timestamp_ms=1700000000000.0 + monotonic_s * 1000.0,
        monotonic_s=monotonic_s,
        data_source="serial",
        data_origin="measured",
        connected=True,
        vehicle=VehicleTelemetry(speed_kmh=50.0, rpm=1500.0, distance_m=10.0, engine_state="running"),
        harvesters=HarvestersGroup(
            teng=HarvesterTelemetry(
                id="teng",
                label="Chassis DIV-TENG",
                harvester_type="DIV-TENG",
                raw=RawHarvesterMetrics(peak_voltage_v=teng_raw_peak_v),
                conditioned=ConditionedChannelMetrics(voltage_v=teng_v, current_a=teng_i),
            ),
            suspension=HarvesterTelemetry(
                id="suspension",
                label="Suspension Linear EM",
                harvester_type="Linear EM",
                raw=RawHarvesterMetrics(peak_voltage_v=18.0),
                conditioned=ConditionedChannelMetrics(voltage_v=susp_v, current_a=susp_i),
            ),
            engine=HarvesterTelemetry(
                id="engine",
                label="Engine Spring-Mass EM",
                harvester_type="Spring-Mass EM",
                raw=RawHarvesterMetrics(peak_voltage_v=12.0),
                conditioned=ConditionedChannelMetrics(voltage_v=eng_v, current_a=eng_i),
            ),
        ),
        storage=StorageGroup(
            supercapacitor=SupercapacitorTelemetry(voltage_v=sc_v, current_a=sc_i, capacitance_f=10.0),
            battery=BatteryTelemetry(
                voltage_v=bat_v, current_a=bat_i, temperature_c=bat_temp_c, soc_pct=bat_soc_pct
            ),
        ),
        mechanical=MechanicalGroup(engine={"temperature_c": eng_temp_c}),
    )


def test_compute_power_basic_and_sign_and_missing():
    assert compute_power_w(12.0, 0.5) == pytest.approx(6.0)
    # Discharge sign convention: negative current -> negative power
    assert compute_power_w(12.0, -0.5) == pytest.approx(-6.0)
    # Missing value must return None, never 0
    assert compute_power_w(None, 0.5) is None
    assert compute_power_w(12.0, None) is None


def test_supercap_energy_configurable_capacitance():
    assert compute_supercap_energy_j(10.0, 4.0) == pytest.approx(80.0)
    assert compute_supercap_energy_j(25.0, 4.0) == pytest.approx(200.0)
    assert compute_supercap_energy_j(10.0, None) is None


def test_energy_integration_variable_dt_and_gap_skip():
    # First step: no prior timestamp -> no energy added
    e, gap = integrate_energy_step_j(0.0, None, 2.0, None, 0.0, max_dt_s=0.5)
    assert e == 0.0 and not gap

    # Normal step with actual dt = 0.2 s, P from 2 W to 4 W -> avg 3 W * 0.2 s = 0.6 J
    e, gap = integrate_energy_step_j(0.0, 2.0, 4.0, 0.0, 0.2, max_dt_s=0.5)
    assert e == pytest.approx(0.6) and not gap

    # Gap step: dt = 3.0 s > max_dt_s (0.5 s) -> MUST NOT add energy!
    e2, gap2 = integrate_energy_step_j(e, 4.0, 4.0, 0.2, 3.2, max_dt_s=0.5)
    assert e2 == pytest.approx(0.6) and gap2

    # Missing power -> MUST NOT add energy
    e3, gap3 = integrate_energy_step_j(e2, 4.0, None, 3.2, 3.3, max_dt_s=0.5)
    assert e3 == pytest.approx(0.6) and not gap3


def test_total_conditioned_power_only_and_missing():
    assert compute_total_conditioned_power_w(0.05, 6.0, 2.0) == pytest.approx(8.05)
    assert compute_total_conditioned_power_w(None, None, None) is None
    assert compute_total_conditioned_power_w(None, 6.0, None) == pytest.approx(6.0)


def test_calculator_end_to_end_totals_gap_and_soc_na():
    calc = TelemetryCalculator(capacitance_f=20.0, max_integration_dt_s=0.5)

    f0 = calc.process_frame(_make_frame(0, 0.0))
    assert f0.harvesters.teng.conditioned.power_w == pytest.approx(0.05)
    assert f0.harvesters.suspension.conditioned.power_w == pytest.approx(6.0)
    assert f0.harvesters.engine.conditioned.power_w == pytest.approx(2.0)
    # Total conditioned power MUST be 8.05 W (NOT including raw 40V peak!)
    assert f0.totals.conditioned_power_w == pytest.approx(8.05)
    assert f0.totals.power_basis == "conditioned_only"
    # Supercap energy = 0.5 * 20 * 10^2 = 1000 J
    assert f0.storage.supercapacitor.stored_energy_j == pytest.approx(1000.0)
    # SOC stays None (N/A) unless provided by BMS
    assert f0.storage.battery.soc_pct is None

    # After 0.1 s: energy added = 8.05 * 0.1 = 0.805 J
    f1 = calc.process_frame(_make_frame(1, 0.1))
    assert f1.totals.conditioned_energy_j == pytest.approx(0.805, rel=1e-4)
    assert not f1.gap_detected

    # Gap of 5.0 s: energy MUST NOT increase across gap
    f2 = calc.process_frame(_make_frame(2, 5.1))
    assert f2.gap_detected
    assert f2.totals.conditioned_energy_j == pytest.approx(0.805, rel=1e-4)


def test_calculator_alarms_overvoltage_overcurrent_temp_sensor_loss():
    th = ThresholdConfig(
        validated=False,
        teng_cond_overvoltage_v=6.0,
        suspension_cond_overcurrent_a=1.0,
        battery_high_temp_c=45.0,
    )
    calc = TelemetryCalculator(thresholds=th)
    frame = _make_frame(
        0,
        0.0,
        teng_v=7.2,          # overvoltage
        susp_i=1.5,          # overcurrent
        eng_v=None,          # sensor loss
        eng_i=None,
        bat_temp_c=49.0,     # high temperature
    )
    frame.harvesters.engine.raw.peak_voltage_v = None
    out = calc.process_frame(frame)
    codes = {a.code for a in out.active_alarms}
    assert "overvoltage" in codes
    assert "overcurrent" in codes
    assert "high_temperature" in codes
    assert "sensor_loss" in codes
    assert all(not a.threshold_validated for a in out.active_alarms)
    assert out.system_status == "alarm"
