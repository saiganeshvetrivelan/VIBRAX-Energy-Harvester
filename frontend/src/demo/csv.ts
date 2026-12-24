import { TelemetryFrame } from "../types/telemetry";

export const CSV_COLUMNS = [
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
] as const;

export type CsvCell = string | number | boolean | null;

export type CsvRow = Record<(typeof CSV_COLUMNS)[number], CsvCell>;

const EXPORT_HEADER = [
  "# Smart Vehicle Mechanical Energy Harvesting System - Hardware Telemetry Log",
  "# Sign convention: +I/+P = charging storage / sourcing into bus; -I/-P = discharging storage",
  "# Totals use conditioned outputs only. Empty cells = unavailable (N/A).",
  "# Live measured rows are tagged data_origin=measured; prototype simulation rows are",
  "# tagged data_origin=simulated (standby zero frames are not logged).",
];

export function frameToRow(frame: TelemetryFrame): CsvRow {
  return {
    seq: frame.seq,
    timestamp_ms: frame.timestamp_ms,
    monotonic_s: frame.monotonic_s,
    data_source: frame.data_source,
    data_origin: frame.data_origin,
    system_status: frame.system_status,
    gap_detected: frame.gap_detected,
    speed_kmh: frame.vehicle.speed_kmh,
    rpm: frame.vehicle.rpm,
    distance_m: frame.vehicle.distance_m,
    engine_state: frame.vehicle.engine_state,
    teng_raw_peak_v: frame.harvesters.teng.raw.peak_voltage_v,
    teng_raw_rms_v: frame.harvesters.teng.raw.rms_voltage_v,
    teng_cond_v: frame.harvesters.teng.conditioned.voltage_v,
    teng_cond_a: frame.harvesters.teng.conditioned.current_a,
    teng_cond_power_w: frame.harvesters.teng.conditioned.power_w,
    teng_cond_energy_j: frame.harvesters.teng.conditioned.energy_j,
    susp_raw_peak_v: frame.harvesters.suspension.raw.peak_voltage_v,
    susp_raw_rms_v: frame.harvesters.suspension.raw.rms_voltage_v,
    susp_cond_v: frame.harvesters.suspension.conditioned.voltage_v,
    susp_cond_a: frame.harvesters.suspension.conditioned.current_a,
    susp_cond_power_w: frame.harvesters.suspension.conditioned.power_w,
    susp_cond_energy_j: frame.harvesters.suspension.conditioned.energy_j,
    eng_raw_peak_v: frame.harvesters.engine.raw.peak_voltage_v,
    eng_raw_rms_v: frame.harvesters.engine.raw.rms_voltage_v,
    eng_cond_v: frame.harvesters.engine.conditioned.voltage_v,
    eng_cond_a: frame.harvesters.engine.conditioned.current_a,
    eng_cond_power_w: frame.harvesters.engine.conditioned.power_w,
    eng_cond_energy_j: frame.harvesters.engine.conditioned.energy_j,
    total_cond_power_w: frame.totals.conditioned_power_w,
    total_cond_energy_j: frame.totals.conditioned_energy_j,
    supercap_v: frame.storage.supercapacitor.voltage_v,
    supercap_a: frame.storage.supercapacitor.current_a,
    supercap_c_f: frame.storage.supercapacitor.capacitance_f,
    supercap_stored_energy_j: frame.storage.supercapacitor.stored_energy_j,
    battery_v: frame.storage.battery.voltage_v,
    battery_a: frame.storage.battery.current_a,
    battery_temp_c: frame.storage.battery.temperature_c,
    battery_soc_pct: frame.storage.battery.soc_pct,
    battery_soc_source: frame.storage.battery.soc_source,
    chassis_accel_ms2: frame.mechanical.chassis.acceleration_ms2,
    chassis_amp_mm: frame.mechanical.chassis.amplitude_mm,
    chassis_freq_hz: frame.mechanical.chassis.frequency_hz,
    chassis_intensity: frame.mechanical.chassis.intensity_label,
    susp_disp_mm: frame.mechanical.suspension.displacement_mm,
    susp_vel_ms: frame.mechanical.suspension.velocity_ms,
    susp_state: frame.mechanical.suspension.state,
    eng_accel_ms2: frame.mechanical.engine.acceleration_ms2,
    eng_freq_hz: frame.mechanical.engine.frequency_hz,
    eng_temp_c: frame.mechanical.engine.temperature_c,
    eng_harv_disp_mm: frame.mechanical.engine.harvester_displacement_mm,
  };
}

function escapeCell(value: CsvCell): string {
  if (value === null) return "";
  const text = typeof value === "boolean" ? (value ? "True" : "False") : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function formatPythonFloat(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  if (Object.is(value, -0)) return "-0.0";
  const abs = Math.abs(value);
  if (abs !== 0 && (abs >= 1e16 || abs < 1e-4)) {
    return value.toExponential().replace(/e([+-])(\d)$/, "e$10$2");
  }
  const text = String(value);
  return text.includes(".") ? text : `${text}.0`;
}

function formatLine(values: CsvCell[]): string {
  return values.map(escapeCell).join(",") + "\r\n";
}

export class SessionLogger {
  loggingEnabled = true;
  private maxRows: number;
  private rows: CsvRow[] = [];

  constructor(maxRows = 20000) {
    this.maxRows = maxRows;
  }

  record(frame: TelemetryFrame): void {
    if (!this.loggingEnabled) return;
    if (frame.data_origin === "standby_zero") return;
    this.rows.push(frameToRow(frame));
    if (this.rows.length > this.maxRows) this.rows.shift();
  }

  clear(): void {
    this.rows = [];
  }

  get rowCount(): number {
    return this.rows.length;
  }

  exportCsv(): string {
    const lines = CSV_COLUMNS.map((col) => escapeCell(col)).join(",") + "\r\n";
    const body = this.rows
      .map((row) =>
        formatLine(
          CSV_COLUMNS.map((col) => {
            const value = row[col];
            if (col === "seq" || typeof value !== "number") return value;
            return formatPythonFloat(value);
          })
        )
      )
      .join("");
    return EXPORT_HEADER.join("\n") + "\n" + lines + body;
  }
}
