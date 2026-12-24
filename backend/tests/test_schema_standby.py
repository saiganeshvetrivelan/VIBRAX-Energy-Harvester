"""Tests for hardware-only telemetry schema and explicit standby-zero frames."""

from __future__ import annotations

from app.calculations import TelemetryCalculator
from app.schema import export_json_schema
from app.sources.serial_source import SerialSource, build_standby_zero_frame


def test_schema_includes_hardware_and_simulation_sources():
    schema = export_json_schema()
    props = schema["properties"]
    assert "simulation" in str(props["data_source"])
    assert "serial" in str(props["data_source"])
    assert "csv_replay" in str(props["data_source"])
    assert "simulated" in str(props["data_origin"])
    assert "standby_zero" in str(props["data_origin"])
    assert "measured" in str(props["data_origin"])


def test_standby_frame_has_every_value_zero_and_no_alarms():
    frame = build_standby_zero_frame(seq=0, monotonic_s=0.0, capacitance_f=10.0)
    calc = TelemetryCalculator(capacitance_f=10.0)
    out = calc.process_frame(frame)

    assert out.data_source == "serial"
    assert out.data_origin == "standby_zero"
    assert out.connected is False
    assert out.vehicle.speed_kmh == 0.0
    assert out.vehicle.rpm == 0.0
    assert out.vehicle.distance_m == 0.0

    for ch_name in ("teng", "suspension", "engine"):
        h = getattr(out.harvesters, ch_name)
        assert h.raw.peak_voltage_v == 0.0
        assert h.conditioned.voltage_v == 0.0
        assert h.conditioned.current_a == 0.0
        assert h.conditioned.power_w == 0.0
        assert h.conditioned.energy_j == 0.0

    assert out.storage.supercapacitor.voltage_v == 0.0
    assert out.storage.supercapacitor.current_a == 0.0
    assert out.storage.supercapacitor.stored_energy_j == 0.0
    assert out.storage.battery.voltage_v == 0.0
    assert out.storage.battery.current_a == 0.0
    assert out.storage.battery.temperature_c == 0.0
    assert out.storage.battery.soc_pct == 0.0
    assert out.totals.conditioned_power_w == 0.0
    assert out.totals.conditioned_energy_j == 0.0
    assert out.active_alarms == []


def test_serial_source_without_port_emits_standby_zero():
    src = SerialSource(port="", baudrate=115200, capacitance_f=10.0)
    src.start()
    f = src.read_frame()
    assert f is not None
    assert f.data_origin == "standby_zero"
    assert f.connected is False
