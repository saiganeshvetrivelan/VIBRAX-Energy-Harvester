"""Tests for Stage 4 serial NDJSON parser and CSV replay source."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.calculations import TelemetryCalculator
from app.logger import SessionLogger
from app.sources.csv_source import CsvReplaySource
from app.sources.serial_source import parse_serial_ndjson_line


def test_serial_ndjson_parses_waveforms_and_preserves_missing_as_none():
    payload = {
        "timestamp_ms": 1735049251000,
        "vehicle": {"speed_kmh": 42.5, "rpm": 1400},
        "harvesters": {
            "teng": {
                "raw": {
                    "waveform": {
                        "t0_ms": 1735049250950,
                        "sample_rate_hz": 2000,
                        "unit": "V",
                        "kind": "raw",
                        "samples": [0.0, 48.2, -39.5, 1.1],
                    }
                },
                "conditioned": {"voltage_v": 4.9, "current_a": 0.012},
            }
            # suspension & engine omitted -> MUST remain None (N/A), never 0!
        },
        "storage": {
            "supercapacitor": {"voltage_v": 6.4, "current_a": 0.15},
            "battery": {"voltage_v": 12.7, "temperature_c": 31.2},
        },
    }
    frame = parse_serial_ndjson_line(json.dumps(payload), seq=1, capacitance_f=10.0, monotonic_s=0.1)
    assert frame.data_source == "serial"
    assert frame.data_origin == "measured"
    assert frame.harvesters.teng.raw.peak_voltage_v == pytest.approx(48.2)
    assert frame.harvesters.teng.conditioned.voltage_v == pytest.approx(4.9)
    # Missing channels MUST stay None
    assert frame.harvesters.suspension.conditioned.voltage_v is None
    assert frame.harvesters.engine.conditioned.voltage_v is None
    assert frame.harvesters.suspension.sensor_ok is False
    # Battery SOC strictly None when BMS does not send it
    assert frame.storage.battery.soc_pct is None

    calc = TelemetryCalculator(capacitance_f=10.0)
    out = calc.process_frame(frame)
    assert out.totals.conditioned_power_w == pytest.approx(4.9 * 0.012)
    assert any(a.code == "sensor_loss" for a in out.active_alarms)


def test_csv_replay_preserves_origin_and_empty_cells_as_none(tmp_path: Path):
    # Create a tiny CSV via SessionLogger
    payload = {
        "harvesters": {
            "teng": {"conditioned": {"voltage_v": 5.0, "current_a": 0.01}},
            "suspension": {"conditioned": {"voltage_v": 10.0, "current_a": 0.2}},
        },
        "storage": {"supercapacitor": {"voltage_v": 5.0, "current_a": 0.1}},
    }
    f = parse_serial_ndjson_line(json.dumps(payload), seq=0, capacitance_f=10.0, monotonic_s=0.05)
    calc = TelemetryCalculator(capacitance_f=10.0)
    f = calc.process_frame(f)
    logger = SessionLogger()
    logger.record(f)

    csv_file = tmp_path / "test_replay.csv"
    csv_file.write_text(logger.export_csv(), encoding="utf-8")

    src = CsvReplaySource(csv_file, capacitance_f=10.0, loop=True)
    src.start()
    replayed = src.read_frame()
    assert replayed is not None
    assert replayed.data_source == "csv_replay"
    assert replayed.data_origin == "replayed_measured"
    assert replayed.harvesters.teng.conditioned.voltage_v == pytest.approx(5.0)
    # Empty engine cells must stay None
    assert replayed.harvesters.engine.conditioned.voltage_v is None
    assert replayed.storage.battery.soc_pct is None
