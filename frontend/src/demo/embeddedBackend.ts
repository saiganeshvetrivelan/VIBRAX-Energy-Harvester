import {
  AlarmEvent,
  AppStateResponse,
  DataSourceType,
  TelemetryFrame,
  TelemetryWsMessage,
  ThresholdConfig,
} from "../types/telemetry";
import { DEFAULT_THRESHOLDS, OptionalNumber, TelemetryCalculator } from "./calculator";
import { SessionLogger } from "./csv";
import {
  DEFAULT_SAMPLE_RATES_HZ,
  SampleChannel,
  SimulationSource,
} from "./simulation";

export const SIMULATION_TIME_SCALE = 0.1;
export const STREAM_TICK_HZ = 10.0;
export const DEFAULT_CAPACITANCE_F = 10.0;
const MAX_INTEGRATION_DT_S = 0.5;
const SENSOR_LOSS_TIMEOUT_S = 2.0;

const CHANNELS: SampleChannel[] = ["teng", "suspension", "engine"];

export interface SourceSelectOptions {
  serial_port?: string;
  baudrate?: number;
  csv_path?: string;
  scenario?: string;
}

export interface AlarmsResponse {
  thresholds_validated: boolean;
  active: AlarmEvent[];
  events: AlarmEvent[];
}

type TelemetryListener = (message: TelemetryWsMessage) => void;

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export class EmbeddedBackend {
  private sim: SimulationSource;
  private calculator: TelemetryCalculator;
  private logger = new SessionLogger();
  private listeners = new Set<TelemetryListener>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = true;
  private capacitanceF = DEFAULT_CAPACITANCE_F;
  private sampleRatesHz: Record<SampleChannel, number> = { ...DEFAULT_SAMPLE_RATES_HZ };
  private serial = { port: "", baudrate: 115200 };
  private thresholds: ThresholdConfig = { ...DEFAULT_THRESHOLDS };
  private latestFrame: TelemetryFrame | null = null;

  constructor() {
    this.calculator = new TelemetryCalculator({
      capacitanceF: this.capacitanceF,
      maxIntegrationDtS: MAX_INTEGRATION_DT_S,
      sensorLossTimeoutS: SENSOR_LOSS_TIMEOUT_S,
      thresholds: this.thresholds,
    });
    this.sim = new SimulationSource({
      capacitanceF: this.capacitanceF,
      sampleRatesHz: this.sampleRatesHz,
      timeScale: SIMULATION_TIME_SCALE,
    });
    this.sim.start();
  }

  subscribe(listener: TelemetryListener): () => void {
    this.listeners.add(listener);
    if (this.timer === null) {
      this.timer = setInterval(() => this.tick(), 1000 / STREAM_TICK_HZ);
    }
    const message = this.buildMessage();
    if (message) listener(message);
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0 && this.timer !== null) {
        clearInterval(this.timer);
        this.timer = null;
      }
    };
  }

  start(): void {
    this.running = true;
    this.sim.start();
  }

  pause(): void {
    this.running = false;
  }

  reset(): void {
    this.sim.reset();
    this.calculator.reset();
    this.logger.clear();
    this.latestFrame = null;
  }

  tick(): void {
    if (!this.running) return;
    const frame = this.sim.readFrame();
    if (!frame) return;
    frame.running = true;
    const processed = this.calculator.processFrame(frame);
    this.latestFrame = processed;
    this.logger.record(processed);
    const message = this.buildMessage();
    if (!message) return;
    for (const listener of Array.from(this.listeners)) {
      listener(message);
    }
  }

  updateSettings(payload: Record<string, unknown>): void {
    const capacitance = asNumber(payload.supercap_capacitance_f);
    if (capacitance !== null && capacitance > 0) {
      this.capacitanceF = capacitance;
      this.calculator.updateSettings({ capacitanceF: capacitance });
      this.sim.configure({ capacitanceF: capacitance });
    }

    if (payload.sample_rates_hz && typeof payload.sample_rates_hz === "object") {
      const rates = payload.sample_rates_hz as Record<string, unknown>;
      let changed = false;
      for (const ch of CHANNELS) {
        const rate = asNumber(rates[ch]);
        if (rate !== null) {
          this.sampleRatesHz[ch] = rate;
          changed = true;
        }
      }
      if (changed) {
        this.sim.configure({ sampleRatesHz: { ...this.sampleRatesHz } });
      }
    }

    if (payload.thresholds && typeof payload.thresholds === "object") {
      const merged: ThresholdConfig = {
        ...this.thresholds,
        ...(payload.thresholds as Partial<ThresholdConfig>),
        validated: false,
      };
      this.thresholds = merged;
      this.calculator.updateSettings({ thresholds: merged });
    }

    if (payload.serial_port !== undefined && payload.serial_port !== null) {
      this.serial.port = String(payload.serial_port);
    }
    const baudrate = asNumber(payload.serial_baudrate);
    if (baudrate !== null) {
      this.serial.baudrate = Math.trunc(baudrate);
    }
    if (typeof payload.logging_enabled === "boolean") {
      this.logger.loggingEnabled = payload.logging_enabled;
    }
  }

  selectSource(sourceType: DataSourceType, options: SourceSelectOptions = {}): void {
    if (sourceType !== "simulation") {
      throw new Error(
        "The hosted in-browser demo supports only the built-in prototype simulation. " +
          "Run the local FastAPI backend for Serial Hardware or CSV replay."
      );
    }
    this.sim.stop();
    this.sim = new SimulationSource({
      capacitanceF: this.capacitanceF,
      sampleRatesHz: { ...this.sampleRatesHz },
      scenario: options.scenario || "prototype_demo",
      timeScale: SIMULATION_TIME_SCALE,
    });
    this.calculator.reset();
    this.logger.clear();
    this.latestFrame = null;
    if (this.running) {
      this.sim.start();
    }
  }

  getState(): AppStateResponse {
    const status = this.sim.status();
    return {
      running: this.running,
      source: {
        source_type: status.source_type,
        data_origin: status.data_origin,
        sample_rates_hz: { ...status.sample_rates_hz },
        connected: status.connected,
        time_scale: status.time_scale,
        scenario: status.scenario,
        simulated: status.simulated,
        note: status.note,
      },
      capacitance_f: this.capacitanceF,
      sample_rates_hz: { ...this.sampleRatesHz },
      serial: { ...this.serial },
      thresholds: { ...this.thresholds },
      logging_enabled: this.logger.loggingEnabled,
      log_rows: this.logger.rowCount,
      session_peaks_v: this.currentPeaks(),
      alarm_count: this.calculator.eventLogEntries.length,
      latest_frame: this.latestFrame,
      honesty: {
        monitor_only: true,
        protection_in_hardware: true,
        thresholds_validated: false,
        simulation_present: true,
        simulation_active: true,
      },
    };
  }

  getAlarms(): AlarmsResponse {
    return {
      thresholds_validated: false,
      active: this.latestFrame ? this.latestFrame.active_alarms : [],
      events: this.calculator.eventLogEntries,
    };
  }

  exportCsv(): string {
    return this.logger.exportCsv();
  }

  private currentPeaks(): Record<SampleChannel, OptionalNumber> {
    if (!this.latestFrame || this.latestFrame.data_origin === "standby_zero") {
      return { teng: 0.0, suspension: 0.0, engine: 0.0 };
    }
    return { ...this.calculator.sessionPeaksV };
  }

  private buildMessage(): TelemetryWsMessage | null {
    if (!this.latestFrame) return null;
    return {
      type: "telemetry",
      frame: this.latestFrame,
      session_peaks_v: this.currentPeaks(),
      log_rows: this.logger.rowCount,
      logging_enabled: this.logger.loggingEnabled,
    };
  }
}
