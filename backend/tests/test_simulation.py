"""Tests for the clearly-labelled prototype demonstration simulation source."""

from __future__ import annotations

import time

import pytest

from app.calculations import TelemetryCalculator
from app.config_loader import load_app_defaults
from app.engine import TelemetryEngine
from app.schema import ThresholdConfig
from app.sources.simulation_source import SimulationSource


def test_simulation_frames_are_labelled_bounded_and_below_placeholder_thresholds():
    defaults = load_app_defaults()
    th = ThresholdConfig(validated=False, **defaults["thresholds_not_validated"])
    calc = TelemetryCalculator(capacitance_f=10.0, thresholds=th)
    src = SimulationSource(capacitance_f=10.0, sample_rates_hz=defaults["sample_rates_hz"], time_scale=1.0)
    src.start()

    frames = []
    for _ in range(6):
        frame = src.read_frame()
        assert frame is not None
        frames.append(calc.process_frame(frame))
        time.sleep(0.01)

    for idx, f in enumerate(frames):
        assert f.seq == idx
        assert f.data_source == "simulation"
        assert f.data_origin == "simulated"
        assert f.connected is True
        assert f.running is True
        assert f.system_status == "ok"
        assert f.active_alarms == []

        for ch_name in ("teng", "suspension", "engine"):
            h = getattr(f.harvesters, ch_name)
            assert h.sensor_ok is True
            assert h.conditioned.voltage_v is not None
            assert h.conditioned.current_a is not None
            assert h.conditioned.power_w is not None
            assert h.conditioned.active is True

        assert f.harvesters.teng.raw.waveform is not None
        assert len(f.harvesters.teng.raw.waveform.samples) > 0
        assert f.harvesters.teng.raw.peak_voltage_v is not None

        sc = f.storage.supercapacitor
        assert sc.voltage_v is not None
        assert sc.stored_energy_j is not None
        assert sc.power_w is not None
        bat = f.storage.battery
        assert bat.voltage_v is not None
        assert bat.soc_pct is not None
        assert bat.soc_source == "simulation_bms"
        assert bat.power_w is not None

        assert f.totals.conditioned_power_w is not None
        assert f.totals.conditioned_power_w > 0.0
        assert f.totals.conditioned_energy_j is not None
        assert f.totals.power_basis == "conditioned_only"

    assert frames[-1].totals.conditioned_energy_j > 0.0
    assert frames[-1].monotonic_s > frames[0].monotonic_s
    assert frames[-1].vehicle.distance_m > frames[0].vehicle.distance_m


def test_simulation_reset_and_stop():
    src = SimulationSource(capacitance_f=20.0, time_scale=1.0)
    assert src.read_frame() is None

    src.start()
    first = src.read_frame()
    assert first is not None and first.seq == 0

    src.reset()
    after_reset = src.read_frame()
    assert after_reset is not None
    assert after_reset.seq == 0
    assert after_reset.monotonic_s == pytest.approx(0.1, abs=0.02)

    src.stop()
    assert src.read_frame() is None

    status = src.status()
    assert status["source_type"] == "simulation"
    assert status["data_origin"] == "simulated"
    assert status["simulated"] is True
    assert status["time_scale"] == pytest.approx(1.0)


def test_simulation_default_speed_is_slow_motion():
    slow = SimulationSource(capacitance_f=10.0)
    slow.start()
    first = slow.read_frame()
    assert first is not None
    # Default 0.1x scale: one 0.1 s real tick advances simulated time by 0.01 s
    assert first.monotonic_s == pytest.approx(0.01, abs=0.005)
    assert slow.status()["time_scale"] == pytest.approx(0.1)


def test_simulation_defaults_to_slow_motion_time_scale():
    src = SimulationSource()
    assert src.status()["time_scale"] == pytest.approx(0.1)
    src.start()
    f0 = src.read_frame()
    time.sleep(0.1)
    f1 = src.read_frame()
    assert f0 is not None and f1 is not None
    # Slow-motion: simulated elapsed time advances at 0.1x real time.
    assert (f1.monotonic_s - f0.monotonic_s) < 0.08


def test_engine_defaults_to_prototype_simulation_startup(monkeypatch):
    monkeypatch.setattr("app.engine.load_app_defaults", lambda: {**load_app_defaults(), "startup_source": "simulation"})
    engine = TelemetryEngine()
    assert engine.source.source_type == "simulation"
    assert engine.source.data_origin == "simulated"
    assert engine.simulation_time_scale == pytest.approx(0.1)
