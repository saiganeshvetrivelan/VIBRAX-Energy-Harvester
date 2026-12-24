import {
  SuspensionState,
  TelemetryFrame,
  WaveformBlock,
} from "../types/telemetry";

export type SampleChannel = "teng" | "suspension" | "engine";

export const DEFAULT_SAMPLE_RATES_HZ: Record<SampleChannel, number> = {
  teng: 2000,
  suspension: 500,
  engine: 1000,
};

export const DEFAULT_TIME_SCALE = 0.1;

export interface SimulationOptions {
  capacitanceF?: number;
  sampleRatesHz?: Partial<Record<SampleChannel, number>>;
  scenario?: string;
  timeScale?: number;
}

export interface SimulationStatus {
  source_type: "simulation";
  data_origin: "simulated";
  scenario: string;
  simulated: true;
  connected: boolean;
  time_scale: number;
  sample_rates_hz: Record<SampleChannel, number>;
  note: string;
}

const CHANNELS: SampleChannel[] = ["teng", "suspension", "engine"];

function r(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function buildTengWaveform(t: number, sampleRateHz: number, t0Ms: number): WaveformBlock {
  const nSamples = 72;
  const amp = 48.0 + 16.0 * Math.sin(0.43 * t) + 7.0 * Math.sin(1.31 * t + 0.5);
  const samples: number[] = [];
  for (let k = 0; k < nSamples; k++) {
    const x = k / Math.max(1, nSamples - 1);
    const phase = 2.0 * Math.PI * 2.25 * x;
    const val = amp * Math.exp(-2.2 * x) * (Math.sin(phase) + 0.4 * Math.sin(2.0 * phase + 0.5));
    samples.push(r(val, 4));
  }
  return {
    t0_ms: t0Ms,
    sample_rate_hz: sampleRateHz,
    unit: "V",
    kind: "raw",
    samples,
  };
}

function peakRms(samples: number[]): [number, number] {
  let peak = 0;
  let sumSq = 0;
  for (const s of samples) {
    const a = Math.abs(s);
    if (a > peak) peak = a;
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  return [r(peak, 4), r(rms, 4)];
}

export class SimulationSource {
  readonly sourceType = "simulation" as const;
  readonly dataOrigin = "simulated" as const;

  private capacitanceF: number;
  private sampleRatesHz: Record<SampleChannel, number>;
  private scenario: string;
  private timeScale: number;
  private running = false;
  private seq = 0;
  private elapsedS = 0;
  private distanceM = 0;
  private lastReadMono: number | null = null;

  constructor(options: SimulationOptions = {}) {
    this.capacitanceF = Number(options.capacitanceF ?? 10.0);
    this.sampleRatesHz = { ...DEFAULT_SAMPLE_RATES_HZ };
    if (options.sampleRatesHz) {
      for (const ch of CHANNELS) {
        const rate = options.sampleRatesHz[ch];
        if (rate) this.sampleRatesHz[ch] = Number(rate);
      }
    }
    this.scenario = options.scenario || "prototype_demo";
    this.timeScale = Math.max(0.01, Number(options.timeScale ?? DEFAULT_TIME_SCALE));
  }

  start(): void {
    this.running = true;
  }

  stop(): void {
    this.running = false;
  }

  reset(): void {
    this.seq = 0;
    this.elapsedS = 0;
    this.distanceM = 0;
    this.lastReadMono = null;
  }

  configure(options: SimulationOptions): void {
    if (options.capacitanceF) {
      this.capacitanceF = Number(options.capacitanceF);
    }
    if (options.sampleRatesHz) {
      for (const ch of CHANNELS) {
        const rate = options.sampleRatesHz[ch];
        if (rate) this.sampleRatesHz[ch] = Number(rate);
      }
    }
    if (options.scenario) {
      this.scenario = String(options.scenario);
    }
    if (options.timeScale) {
      this.timeScale = Math.max(0.01, Number(options.timeScale));
    }
  }

  readFrame(): TelemetryFrame | null {
    if (!this.running) return null;

    const nowMono = performance.now() / 1000;
    const dt =
      this.lastReadMono === null
        ? 0.1
        : Math.min(0.25, Math.max(0.0, nowMono - this.lastReadMono));
    this.lastReadMono = nowMono;
    const dtSim = dt * this.timeScale;
    this.elapsedS += dtSim;
    const t = this.elapsedS;

    const nowMs = Date.now();

    let speedKmh = 48.0 + 9.0 * Math.sin(0.13 * t) + 3.2 * Math.sin(0.41 * t + 0.6);
    speedKmh = Math.max(0.0, speedKmh);
    const rpm = 940.0 + speedKmh * 18.5 + 85.0 * Math.sin(0.27 * t + 0.3);
    this.distanceM += (speedKmh / 3.6) * dtSim;

    let chAccel =
      1.9 +
      1.1 * Math.sin(2.0 * Math.PI * 1.7 * t) +
      0.55 * Math.sin(2.0 * Math.PI * 4.3 * t + 0.8) +
      0.35 * Math.sin(2.0 * Math.PI * 8.1 * t + 1.9);
    chAccel = Math.max(0.2, chAccel);
    const chAmp = Math.max(
      0.1,
      0.28 + 0.08 * chAccel + 0.05 * Math.sin(2.0 * Math.PI * 2.9 * t + 0.5)
    );
    const chFreq = 9.5 + 1.6 * Math.sin(0.37 * t) + 0.7 * Math.sin(1.13 * t);
    let chIntensity: "low" | "moderate" | "high" | "severe";
    if (chAccel < 1.2) chIntensity = "low";
    else if (chAccel < 2.4) chIntensity = "moderate";
    else if (chAccel < 3.4) chIntensity = "high";
    else chIntensity = "severe";

    const wSusp = 2.0 * Math.PI * 1.15;
    const wSusp2 = 2.0 * Math.PI * 2.4;
    const suspDisp = 17.0 * Math.sin(wSusp * t) + 6.0 * Math.sin(wSusp2 * t + 0.7);
    const suspVel =
      (17.0 * wSusp * Math.cos(wSusp * t) +
        6.0 * wSusp2 * Math.cos(wSusp2 * t + 0.7)) /
      1000.0;
    let suspState: SuspensionState;
    if (suspVel > 0.02) suspState = "compression";
    else if (suspVel < -0.02) suspState = "rebound";
    else suspState = "neutral";

    const engAccel =
      2.6 +
      0.85 * Math.sin(2.0 * Math.PI * 5.2 * t) +
      0.45 * Math.sin(2.0 * Math.PI * 11.4 * t + 1.1) +
      0.25 * Math.sin(0.9 * t);
    const engFreq = 28.0 + 3.2 * Math.sin(0.29 * t) + 1.4 * Math.sin(0.83 * t + 0.4);
    const engTemp = 86.5 + 2.2 * Math.sin(0.047 * t) + 0.7 * Math.sin(0.61 * t);
    const engDisp =
      1.75 +
      0.75 * Math.sin(2.0 * Math.PI * 4.8 * t + 0.2) +
      0.3 * Math.sin(2.0 * Math.PI * 8.6 * t + 0.9);

    const tengWf = buildTengWaveform(t, this.sampleRatesHz.teng, nowMs);
    const [tengRawPeak, tengRawRms] = peakRms(tengWf.samples);
    const tengV = 4.15 + 0.65 * Math.sin(0.29 * t) + 0.28 * Math.sin(0.77 * t + 0.4);
    const tengI =
      0.0115 +
      0.0055 * Math.sin(0.33 * t + 0.8) +
      0.003 * Math.sin(0.91 * t) +
      0.0015 * Math.abs(Math.sin(1.7 * t));

    const suspRawPeak = 15.0 + 4.0 * Math.sin(0.31 * t) + 2.0 * Math.sin(0.83 * t + 0.2);
    const suspRawRms = suspRawPeak * (0.36 + 0.03 * Math.sin(0.67 * t));
    const suspRawI = 0.85 + 0.25 * Math.sin(0.27 * t);
    const suspV = 18.5 + 4.0 * Math.sin(0.25 * t) + 1.4 * Math.sin(0.71 * t + 0.5);
    const suspI = 0.58 + 0.3 * Math.sin(0.29 * t + 0.3) + 0.12 * Math.sin(0.89 * t);

    const engRawPeak = 9.5 + 2.5 * Math.sin(0.37 * t) + 1.2 * Math.sin(1.03 * t + 0.6);
    const engRawRms = engRawPeak * 0.35;
    const engRawI = 0.42 + 0.11 * Math.sin(0.31 * t);
    const engV = 11.4 + 2.4 * Math.sin(0.33 * t) + 1.0 * Math.sin(0.89 * t + 0.4);
    const engI = 0.42 + 0.22 * Math.sin(0.41 * t + 0.2) + 0.08 * Math.sin(1.07 * t);

    const scV = 9.7 + 1.6 * Math.sin(0.081 * t) + 0.35 * Math.sin(0.23 * t + 0.5);
    const scI = 0.38 + 0.28 * Math.sin(0.19 * t + 0.2) + 0.08 * Math.sin(0.57 * t);
    const batV = 12.85 + 0.22 * Math.sin(0.091 * t) + 0.08 * Math.sin(0.33 * t + 0.6);
    const batI = 0.21 + 0.13 * Math.sin(0.17 * t + 0.7) + 0.05 * Math.sin(0.53 * t);
    const batTemp = 31.5 + 1.8 * Math.sin(0.043 * t) + 0.5 * Math.sin(0.59 * t);
    const batSoc = 74.0 + 7.0 * Math.sin(0.031 * t) + 2.0 * Math.sin(0.11 * t + 0.5);

    const frame: TelemetryFrame = {
      schema_version: "1.1.0",
      seq: this.seq,
      timestamp_ms: nowMs,
      monotonic_s: r(t, 5),
      data_source: "simulation",
      data_origin: "simulated",
      connected: true,
      running: true,
      gap_detected: false,
      system_status: "ok",
      vehicle: {
        speed_kmh: r(speedKmh, 2),
        rpm: r(rpm, 1),
        distance_m: r(this.distanceM, 2),
        engine_state: "running",
      },
      harvesters: {
        teng: {
          id: "teng",
          label: "Chassis DIV-TENG",
          harvester_type: "DIV-TENG",
          raw: {
            peak_voltage_v: tengRawPeak,
            rms_voltage_v: tengRawRms,
            peak_current_a: null,
            waveform: tengWf,
          },
          conditioned: {
            voltage_v: r(tengV),
            current_a: r(tengI, 5),
            power_w: null,
            energy_j: null,
            active: tengI > 0.0005,
          },
          sensor_ok: true,
        },
        suspension: {
          id: "suspension",
          label: "Suspension Linear EM",
          harvester_type: "Linear EM",
          raw: {
            peak_voltage_v: r(suspRawPeak),
            rms_voltage_v: r(suspRawRms),
            peak_current_a: r(suspRawI),
            waveform: null,
          },
          conditioned: {
            voltage_v: r(suspV),
            current_a: r(suspI),
            power_w: null,
            energy_j: null,
            active: suspI > 0.001,
          },
          sensor_ok: true,
        },
        engine: {
          id: "engine",
          label: "Engine Spring-Mass EM",
          harvester_type: "Spring-Mass EM",
          raw: {
            peak_voltage_v: r(engRawPeak),
            rms_voltage_v: r(engRawRms),
            peak_current_a: r(engRawI),
            waveform: null,
          },
          conditioned: {
            voltage_v: r(engV),
            current_a: r(engI),
            power_w: null,
            energy_j: null,
            active: engI > 0.001,
          },
          sensor_ok: true,
        },
      },
      storage: {
        supercapacitor: {
          voltage_v: r(scV, 3),
          current_a: r(scI, 4),
          capacitance_f: this.capacitanceF,
          stored_energy_j: null,
          power_w: null,
        },
        battery: {
          voltage_v: r(batV, 3),
          current_a: r(batI, 4),
          temperature_c: r(batTemp, 2),
          soc_pct: r(batSoc, 1),
          soc_source: "simulation_bms",
          power_w: null,
        },
      },
      mechanical: {
        chassis: {
          acceleration_ms2: r(chAccel, 3),
          amplitude_mm: r(chAmp, 3),
          frequency_hz: r(chFreq, 2),
          intensity_label: chIntensity,
        },
        suspension: {
          displacement_mm: r(suspDisp, 2),
          velocity_ms: r(suspVel, 4),
          state: suspState,
        },
        engine: {
          acceleration_ms2: r(engAccel, 3),
          frequency_hz: r(engFreq, 2),
          temperature_c: r(engTemp, 2),
          harvester_displacement_mm: r(engDisp, 3),
        },
      },
      totals: {
        conditioned_power_w: null,
        conditioned_energy_j: null,
        power_basis: "conditioned_only",
      },
      active_alarms: [],
    };
    this.seq += 1;
    return frame;
  }

  status(): SimulationStatus {
    return {
      source_type: "simulation",
      data_origin: "simulated",
      scenario: this.scenario,
      simulated: true,
      connected: this.running,
      time_scale: this.timeScale,
      sample_rates_hz: { ...this.sampleRatesHz },
      note: "Synthetic prototype demo data — not measured sensor data",
    };
  }
}
