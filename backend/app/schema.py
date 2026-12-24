"""Versioned telemetry JSON schema for sensor data (Serial NDJSON, CSV Replay, Simulation).

CONVENTIONS (single source of truth):
- Units are encoded in field suffixes (_ms, _hz, _v, _a, _w, _j, _f, _c, _kmh, _m, _mm, _ms2, _pct).
- When no serial hardware sensor is connected yet, standby frames emit explicit zero values
  tagged `data_origin: "standby_zero"` and `connected: false`.
- Prototype demo frames from the built-in simulator are explicitly tagged
  `data_source: "simulation"` and `data_origin: "simulated"` (synthetic, NOT measured).
- Once real hardware is connected (`data_origin: "measured"`), any omitted/unavailable
  measurement is ALWAYS JSON null (Python None) and rendered as "N/A".
- Sign convention for current and power:
    + (positive): power/current flowing FROM harvester INTO conditioning/storage (charging storage).
    - (negative): power/current flowing OUT OF storage (discharging storage).
  Raw bipolar waveform samples preserve instantaneous AC polarity (+ / -).
- Raw vs. Conditioned:
    Every generator explicitly separates `raw` (before rectification/PMIC) and
    `conditioned` (after protection/rectification/PMIC).
    System totals sum CONDITIONED channel powers/energies ONLY.
- Waveform sample blocks:
    Each generator carries a timestamped block (`t0_ms`, `sample_rate_hz`, `samples`)
    so short bipolar TENG pulses are preserved even when UI refresh is slower.
"""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field

SCHEMA_VERSION = "1.1.0"

DataSourceType = Literal["serial", "csv_replay", "simulation"]
DataOriginType = Literal["standby_zero", "measured", "replayed_measured", "simulated"]
EngineState = Literal["off", "idle", "running", "unknown"]
SuspensionState = Literal["compression", "rebound", "neutral", "unknown"]
AlarmSeverity = Literal["info", "warning", "critical"]
AlarmCode = Literal[
    "overvoltage",
    "overcurrent",
    "high_temperature",
    "sensor_loss",
    "parse_error",
]
ChannelName = Literal["teng", "suspension", "engine", "supercap", "battery", "system"]


class WaveformBlock(BaseModel):
    """Timestamped high-rate sample block preserving short pulses (e.g. DIV-TENG)."""

    t0_ms: float = Field(..., description="Unix epoch timestamp of the first sample (ms).")
    sample_rate_hz: float = Field(..., gt=0, description="Sampling frequency of samples (Hz).")
    unit: Literal["V", "A", "m/s2", "mm"] = Field("V", description="Physical unit of samples.")
    kind: Literal["raw", "conditioned"] = Field("raw", description="Raw or conditioned signal.")
    samples: list[float] = Field(default_factory=list, description="Ordered waveform samples.")


class RawHarvesterMetrics(BaseModel):
    """Pre-conditioning electrical output directly from the harvester element."""

    peak_voltage_v: Optional[float] = Field(None, description="Peak |V| in current block (V).")
    rms_voltage_v: Optional[float] = Field(None, description="RMS voltage in current block (V).")
    peak_current_a: Optional[float] = Field(None, description="Peak |I| if measured (A).")
    waveform: Optional[WaveformBlock] = Field(None, description="Raw voltage waveform block.")


class ConditionedChannelMetrics(BaseModel):
    """Post-protection, post-rectification, post-PMIC electrical output."""

    voltage_v: Optional[float] = Field(None, description="Conditioned DC voltage (V).")
    current_a: Optional[float] = Field(
        None, description="Conditioned DC current (A); + = sourcing into storage."
    )
    power_w: Optional[float] = Field(
        None, description="Computed P = V * I (W); filled by calculations module."
    )
    energy_j: Optional[float] = Field(
        None, description="Accumulated E = sum(V * I * dt) (J); skips data gaps."
    )
    active: Optional[bool] = Field(
        None, description="True if generator is actively producing measurable output."
    )


class HarvesterTelemetry(BaseModel):
    """Complete telemetry for one independent harvester channel."""

    id: Literal["teng", "suspension", "engine"]
    label: str
    harvester_type: str
    raw: RawHarvesterMetrics = Field(default_factory=RawHarvesterMetrics)
    conditioned: ConditionedChannelMetrics = Field(default_factory=ConditionedChannelMetrics)
    sensor_ok: bool = Field(True, description="False when channel data is missing or timed out.")


class HarvestersGroup(BaseModel):
    teng: HarvesterTelemetry
    suspension: HarvesterTelemetry
    engine: HarvesterTelemetry


class SupercapacitorTelemetry(BaseModel):
    """Managed supercapacitor storage stage."""

    voltage_v: Optional[float] = Field(None, description="Supercapacitor voltage (V).")
    current_a: Optional[float] = Field(
        None, description="Supercap current (A); + = charging, - = discharging."
    )
    capacitance_f: float = Field(..., gt=0, description="Configured capacitance C (F).")
    stored_energy_j: Optional[float] = Field(
        None, description="Computed E = 0.5 * C * V^2 (J)."
    )
    power_w: Optional[float] = Field(
        None, description="Computed P = V * I (W); + = charging, - = discharging."
    )


class BatteryTelemetry(BaseModel):
    """Managed battery storage stage (isolated from supercap, not directly paralleled)."""

    voltage_v: Optional[float] = Field(None, description="Battery terminal voltage (V).")
    current_a: Optional[float] = Field(
        None, description="Battery current (A); + = charging, - = discharging."
    )
    temperature_c: Optional[float] = Field(None, description="Battery temperature (deg C).")
    soc_pct: Optional[float] = Field(
        None,
        description="State of Charge (0-100%); null (N/A) unless BMS/estimator supplies it.",
    )
    soc_source: Optional[str] = Field(
        None, description="Identifies BMS or estimator providing SOC; null if unavailable."
    )
    power_w: Optional[float] = Field(
        None, description="Computed P = V * I (W); + = charging, - = discharging."
    )


class StorageGroup(BaseModel):
    supercapacitor: SupercapacitorTelemetry
    battery: BatteryTelemetry


class VehicleTelemetry(BaseModel):
    speed_kmh: Optional[float] = Field(None, description="Vehicle road speed (km/h).")
    rpm: Optional[float] = Field(None, description="Engine speed (RPM).")
    distance_m: Optional[float] = Field(None, description="Accumulated trip distance (m).")
    engine_state: EngineState = Field("unknown", description="Engine operating state.")


class ChassisKinematics(BaseModel):
    acceleration_ms2: Optional[float] = Field(None, description="Chassis acceleration (m/s^2).")
    amplitude_mm: Optional[float] = Field(None, description="Chassis vibration displacement amplitude (mm).")
    frequency_hz: Optional[float] = Field(None, description="Dominant chassis frequency (Hz).")
    intensity_label: Optional[Literal["none", "low", "moderate", "high", "severe"]] = Field(
        None, description="Qualitative vibration intensity band."
    )


class SuspensionKinematics(BaseModel):
    displacement_mm: Optional[float] = Field(None, description="Relative suspension displacement (mm).")
    velocity_ms: Optional[float] = Field(None, description="Relative suspension velocity (m/s).")
    state: SuspensionState = Field("unknown", description="Compression / rebound / neutral.")


class EngineKinematics(BaseModel):
    acceleration_ms2: Optional[float] = Field(None, description="Engine block vibration acceleration (m/s^2).")
    frequency_hz: Optional[float] = Field(None, description="Dominant engine excitation frequency (Hz).")
    temperature_c: Optional[float] = Field(None, description="Engine housing temperature (deg C).")
    harvester_displacement_mm: Optional[float] = Field(
        None, description="Spring-mass harvester relative displacement (mm)."
    )


class MechanicalGroup(BaseModel):
    chassis: ChassisKinematics = Field(default_factory=ChassisKinematics)
    suspension: SuspensionKinematics = Field(default_factory=SuspensionKinematics)
    engine: EngineKinematics = Field(default_factory=EngineKinematics)


class TotalsGroup(BaseModel):
    """Aggregate conditioned outputs ONLY (never sums raw generator outputs)."""

    conditioned_power_w: Optional[float] = Field(
        None, description="Sum of the three conditioned channel powers (W)."
    )
    conditioned_energy_j: Optional[float] = Field(
        None, description="Sum of the three conditioned channel accumulated energies (J)."
    )
    power_basis: Literal["conditioned_only"] = "conditioned_only"


class AlarmEvent(BaseModel):
    id: str
    timestamp_ms: float
    severity: AlarmSeverity
    code: AlarmCode
    channel: ChannelName
    message: str
    value: Optional[float] = None
    threshold: Optional[float] = None
    unit: Optional[str] = None
    threshold_validated: bool = False
    active: bool = True


class SignConventionMeta(BaseModel):
    current_positive: str = "Charging storage / sourcing power into conditioning bus"
    current_negative: str = "Discharging storage"
    totals_basis: str = "Conditioned outputs only (never raw generator outputs)"
    missing_value_encoding: str = "null (displayed as N/A when live hardware omits a field)"


class TelemetryFrame(BaseModel):
    """Top-level telemetry message streamed over WebSocket / stored as NDJSON."""

    schema_version: str = Field(SCHEMA_VERSION)
    seq: int = Field(..., ge=0, description="Monotonic sequence counter.")
    timestamp_ms: float = Field(..., description="Unix epoch timestamp of frame (ms).")
    monotonic_s: float = Field(..., description="Monotonic elapsed timestamp for dt integration (s).")
    data_source: DataSourceType
    data_origin: DataOriginType
    connected: bool = Field(False, description="True when active hardware/replay source is connected.")
    running: bool = Field(True, description="True when acquisition/stream is running (not paused).")
    gap_detected: bool = Field(False, description="True if dt exceeded max_integration_dt_s.")
    system_status: Literal["ok", "warning", "alarm", "paused", "disconnected", "no_data"] = "disconnected"
    sign_convention: SignConventionMeta = Field(default_factory=SignConventionMeta)
    vehicle: VehicleTelemetry
    harvesters: HarvestersGroup
    storage: StorageGroup
    mechanical: MechanicalGroup
    totals: TotalsGroup = Field(default_factory=TotalsGroup)
    active_alarms: list[AlarmEvent] = Field(default_factory=list)


class ThresholdConfig(BaseModel):
    """Editable placeholder alarm thresholds — explicitly NOT VALIDATED."""

    validated: bool = False
    teng_raw_overvoltage_v: float = Field(120.0, gt=0)
    teng_cond_overvoltage_v: float = Field(6.5, gt=0)
    teng_cond_overcurrent_a: float = Field(0.05, gt=0)
    suspension_cond_overvoltage_v: float = Field(28.0, gt=0)
    suspension_cond_overcurrent_a: float = Field(1.8, gt=0)
    engine_cond_overvoltage_v: float = Field(18.0, gt=0)
    engine_cond_overcurrent_a: float = Field(1.0, gt=0)
    supercap_overvoltage_v: float = Field(15.0, gt=0)
    supercap_overcurrent_a: float = Field(2.0, gt=0)
    battery_overvoltage_v: float = Field(14.8, gt=0)
    battery_overcurrent_a: float = Field(2.5, gt=0)
    battery_high_temp_c: float = Field(50.0)
    engine_high_temp_c: float = Field(105.0)


def export_json_schema() -> dict:
    return TelemetryFrame.model_json_schema()
