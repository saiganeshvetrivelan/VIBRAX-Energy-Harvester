export type DataSourceType = "serial" | "csv_replay" | "simulation";
export type DataOriginType =
  | "standby_zero"
  | "measured"
  | "replayed_measured"
  | "simulated";
export type EngineState = "off" | "idle" | "running" | "unknown";
export type SuspensionState = "compression" | "rebound" | "neutral" | "unknown";
export type AlarmSeverity = "info" | "warning" | "critical";
export type SystemStatus =
  | "ok"
  | "warning"
  | "alarm"
  | "paused"
  | "disconnected"
  | "no_data";

export interface WaveformBlock {
  t0_ms: number;
  sample_rate_hz: number;
  unit: string;
  kind: "raw" | "conditioned";
  samples: number[];
}

export interface HarvesterTelemetry {
  id: "teng" | "suspension" | "engine";
  label: string;
  harvester_type: string;
  raw: {
    peak_voltage_v: number | null;
    rms_voltage_v: number | null;
    peak_current_a: number | null;
    waveform: WaveformBlock | null;
  };
  conditioned: {
    voltage_v: number | null;
    current_a: number | null;
    power_w: number | null;
    energy_j: number | null;
    active: boolean | null;
  };
  sensor_ok: boolean;
}

export interface AlarmEvent {
  id: string;
  timestamp_ms: number;
  severity: AlarmSeverity;
  code: string;
  channel: string;
  message: string;
  value: number | null;
  threshold: number | null;
  unit: string | null;
  threshold_validated: boolean;
  active: boolean;
}

export interface TelemetryFrame {
  schema_version: string;
  seq: number;
  timestamp_ms: number;
  monotonic_s: number;
  data_source: DataSourceType;
  data_origin: DataOriginType;
  connected: boolean;
  running: boolean;
  gap_detected: boolean;
  system_status: SystemStatus;
  vehicle: {
    speed_kmh: number | null;
    rpm: number | null;
    distance_m: number | null;
    engine_state: EngineState;
  };
  harvesters: {
    teng: HarvesterTelemetry;
    suspension: HarvesterTelemetry;
    engine: HarvesterTelemetry;
  };
  storage: {
    supercapacitor: {
      voltage_v: number | null;
      current_a: number | null;
      capacitance_f: number;
      stored_energy_j: number | null;
      power_w: number | null;
    };
    battery: {
      voltage_v: number | null;
      current_a: number | null;
      temperature_c: number | null;
      soc_pct: number | null;
      soc_source: string | null;
      power_w: number | null;
    };
  };
  mechanical: {
    chassis: {
      acceleration_ms2: number | null;
      amplitude_mm: number | null;
      frequency_hz: number | null;
      intensity_label: "none" | "low" | "moderate" | "high" | "severe" | null;
    };
    suspension: {
      displacement_mm: number | null;
      velocity_ms: number | null;
      state: SuspensionState;
    };
    engine: {
      acceleration_ms2: number | null;
      frequency_hz: number | null;
      temperature_c: number | null;
      harvester_displacement_mm: number | null;
    };
  };
  totals: {
    conditioned_power_w: number | null;
    conditioned_energy_j: number | null;
    power_basis: "conditioned_only";
  };
  active_alarms: AlarmEvent[];
}

export interface TelemetryWsMessage {
  type: "telemetry";
  frame: TelemetryFrame;
  session_peaks_v: Record<"teng" | "suspension" | "engine", number | null>;
  log_rows: number;
  logging_enabled: boolean;
}

export interface ThresholdConfig {
  validated: boolean;
  teng_raw_overvoltage_v: number;
  teng_cond_overvoltage_v: number;
  teng_cond_overcurrent_a: number;
  suspension_cond_overvoltage_v: number;
  suspension_cond_overcurrent_a: number;
  engine_cond_overvoltage_v: number;
  engine_cond_overcurrent_a: number;
  supercap_overvoltage_v: number;
  supercap_overcurrent_a: number;
  battery_overvoltage_v: number;
  battery_overcurrent_a: number;
  battery_high_temp_c: number;
  engine_high_temp_c: number;
}

export interface AppStateResponse {
  running: boolean;
  source: {
    source_type: DataSourceType;
    data_origin: DataOriginType;
    sample_rates_hz?: Record<string, number>;
    port?: string;
    baudrate?: number;
    connected?: boolean;
    receiving_data?: boolean;
    parse_errors?: number;
    csv_file?: string;
    progress?: string;
    error?: string | null;
    time_scale?: number;
    scenario?: string;
    simulated?: boolean;
    note?: string;
  };
  capacitance_f: number;
  sample_rates_hz: { teng: number; suspension: number; engine: number };
  serial: { port: string; baudrate: number };
  thresholds: ThresholdConfig;
  logging_enabled: boolean;
  log_rows: number;
  session_peaks_v: Record<string, number | null>;
  alarm_count: number;
  latest_frame?: TelemetryFrame | null;
  honesty?: {
    monitor_only: boolean;
    protection_in_hardware: boolean;
    thresholds_validated: boolean;
    simulation_present: boolean;
    simulation_active: boolean;
  };
}
