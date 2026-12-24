# Telemetry JSON Schema & Conventions (`v1.1.0`)

Machine-readable JSON Schema: [`shared/telemetry.schema.json`](../shared/telemetry.schema.json)

The system accepts **real sensor data** (`serial` NDJSON via `pyserial` or `csv_replay` of logged measured CSV files) and also provides a clearly-labelled **prototype demonstration simulation** (`data_source: "simulation"`, `data_origin: "simulated"`) that emits synthetic demo frames when no hardware is attached.

## 1. Standby vs. Live Hardware vs. Simulation Behavior
- **Before hardware connects (`data_origin: "standby_zero"`):** The backend emits explicit zero-baseline frames (`connected: false`) so every gauge, card, storage readout, and chart sits cleanly at `0` while awaiting sensor input. Standby zero frames are **not** logged into exported CSV files.
- **Once real hardware connects (`data_origin: "measured"`):** Every omitted or unmeasured field is JSON `null` (rendered as **`N/A`**) — never invented as `0`.
- **Prototype simulation (`data_source: "simulation"`, `data_origin: "simulated"`):** Synthetic driving-cycle data for demos, clearly labelled `SIMULATION — PROTOTYPE DEMO DATA (NOT MEASURED)` in the UI and exported CSV. Not measured sensor data. By default it runs in slow motion (`simulation_time_scale: 0.1` in `backend/config/app_defaults.json`) so changing values are easy to follow; set to `1.0` for real-time evolution.
- **Battery SOC:** `storage.battery.soc_pct` is `null` (`N/A`) on live hardware unless a BMS or estimator explicitly provides it (along with `soc_source`). The simulation supplies an explicitly simulated estimator (`soc_source: "simulation_bms"`).
- **Raw vs. Conditioned:** Every generator separates `raw` (pre-conditioning waveform/peak) and `conditioned` (post-protection/rectification/PMIC DC metrics). `totals.conditioned_power_w` and `totals.conditioned_energy_j` sum **conditioned** outputs only.

## 2. Sign Convention
| Quantity | Positive (`+`) | Negative (`-`) |
| --- | --- | --- |
| Conditioned / storage current (`_a`) | Charging storage / sourcing into bus | Discharging storage |
| Power (`_w = V * I`) | Generating / charging into storage | Discharging storage |
| Raw waveform samples (`V`) | Instantaneous AC / bipolar polarity | Opposite polarity |
| Suspension velocity (`_ms`) | Compression stroke | Rebound stroke |

## 3. High-Rate Waveform Sample Blocks
Each harvester carries a timestamped `waveform` block so short DIV-TENG impact pulses are not lost at screen refresh rate:

```json
{
  "t0_ms": 1735049250950,
  "sample_rate_hz": 2000,
  "unit": "V",
  "kind": "raw",
  "samples": [0.0, 12.4, 58.1, -44.2, 2.3]
}
```

## 4. Serial NDJSON Example (Microcontroller / DAQ -> Backend)
Send one single-line JSON object terminated by `\n` at 115200 baud:

```json
{"monotonic_s":1.25,"vehicle":{"speed_kmh":38.2,"rpm":1420},"harvesters":{"teng":{"raw":{"waveform":{"sample_rate_hz":2000,"unit":"V","kind":"raw","samples":[0.0,32.5,-24.1,0.4]}},"conditioned":{"voltage_v":4.8,"current_a":0.011}},"suspension":{"conditioned":{"voltage_v":11.2,"current_a":0.42}},"engine":{"conditioned":{"voltage_v":7.9,"current_a":0.24}}},"storage":{"supercapacitor":{"voltage_v":8.4,"current_a":0.21},"battery":{"voltage_v":12.65,"current_a":0.10,"temperature_c":31.5}}}
```
