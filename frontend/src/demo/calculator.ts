import {
  AlarmEvent,
  AlarmSeverity,
  TelemetryFrame,
  ThresholdConfig,
} from "../types/telemetry";

type HarvesterChannel = "teng" | "suspension" | "engine";
type AlarmChannel = HarvesterChannel | "supercap" | "battery" | "system";
type AlarmCode =
  | "overvoltage"
  | "overcurrent"
  | "high_temperature"
  | "sensor_loss"
  | "parse_error";

export const DEFAULT_THRESHOLDS: ThresholdConfig = {
  validated: false,
  teng_raw_overvoltage_v: 120.0,
  teng_cond_overvoltage_v: 6.5,
  teng_cond_overcurrent_a: 0.05,
  suspension_cond_overvoltage_v: 28.0,
  suspension_cond_overcurrent_a: 1.8,
  engine_cond_overvoltage_v: 18.0,
  engine_cond_overcurrent_a: 1.0,
  supercap_overvoltage_v: 15.0,
  supercap_overcurrent_a: 2.0,
  battery_overvoltage_v: 14.8,
  battery_overcurrent_a: 2.5,
  battery_high_temp_c: 50.0,
  engine_high_temp_c: 105.0,
};

const CHANNELS: HarvesterChannel[] = ["teng", "suspension", "engine"];

export type OptionalNumber = number | null;

export function computePowerW(voltageV: OptionalNumber, currentA: OptionalNumber): OptionalNumber {
  if (voltageV === null || currentA === null) return null;
  return voltageV * currentA;
}

export function computeSupercapEnergyJ(
  capacitanceF: number,
  voltageV: OptionalNumber
): OptionalNumber {
  if (voltageV === null || capacitanceF <= 0) return null;
  return 0.5 * capacitanceF * (voltageV * voltageV);
}

export function integrateEnergyStepJ(
  prevEnergyJ: number,
  prevPowerW: OptionalNumber,
  currPowerW: OptionalNumber,
  prevTimestampS: OptionalNumber,
  currTimestampS: number,
  maxDtS: number
): [number, boolean] {
  if (prevTimestampS === null) return [prevEnergyJ, false];
  const dtS = currTimestampS - prevTimestampS;
  if (dtS <= 0.0) return [prevEnergyJ, false];
  if (dtS > maxDtS) return [prevEnergyJ, true];
  if (prevPowerW === null || currPowerW === null) return [prevEnergyJ, false];
  const deltaJ = 0.5 * (prevPowerW + currPowerW) * dtS;
  return [prevEnergyJ + deltaJ, false];
}

export function computeTotalConditionedPowerW(
  pTengW: OptionalNumber,
  pSuspensionW: OptionalNumber,
  pEngineW: OptionalNumber
): OptionalNumber {
  const valid = [pTengW, pSuspensionW, pEngineW].filter((p): p is number => p !== null);
  if (valid.length === 0) return null;
  return valid.reduce((sum, p) => sum + p, 0);
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function shortId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().slice(0, 8);
  }
  const raw = Math.random().toString(36).slice(2, 10);
  return raw.padEnd(8, "0");
}

interface ChannelState {
  energyJ: number;
  prevPowerW: OptionalNumber;
  prevTimestampS: OptionalNumber;
  peakVoltageSessionV: OptionalNumber;
}

export interface CalculatorOptions {
  capacitanceF?: number;
  maxIntegrationDtS?: number;
  sensorLossTimeoutS?: number;
  thresholds?: ThresholdConfig;
  maxEventLog?: number;
}

export interface CalculatorSettings {
  capacitanceF?: number;
  maxIntegrationDtS?: number;
  sensorLossTimeoutS?: number;
  thresholds?: ThresholdConfig;
}

interface TriggerInfo {
  severity: AlarmSeverity;
  code: AlarmCode;
  channel: AlarmChannel;
  message: string;
  value: OptionalNumber;
  threshold: OptionalNumber;
  unit: string | null;
}

export class TelemetryCalculator {
  capacitanceF: number;
  maxIntegrationDtS: number;
  sensorLossTimeoutS: number;
  thresholds: ThresholdConfig;
  private maxEventLog: number;
  private channels!: Record<HarvesterChannel, ChannelState>;
  private activeAlarmKeys!: Map<string, AlarmEvent>;
  private eventLog: AlarmEvent[] = [];
  private lastFrameTsS: OptionalNumber = null;
  private lastValidChannelTsS!: Record<HarvesterChannel, OptionalNumber>;

  constructor(options: CalculatorOptions = {}) {
    this.capacitanceF = Math.max(1e-6, Number(options.capacitanceF ?? 10.0));
    this.maxIntegrationDtS = Math.max(0.01, Number(options.maxIntegrationDtS ?? 0.5));
    this.sensorLossTimeoutS = Math.max(0.1, Number(options.sensorLossTimeoutS ?? 2.0));
    this.thresholds = options.thresholds ?? { ...DEFAULT_THRESHOLDS };
    this.maxEventLog = options.maxEventLog ?? 500;
    this.reset();
  }

  reset(): void {
    this.channels = {
      teng: { energyJ: 0, prevPowerW: null, prevTimestampS: null, peakVoltageSessionV: null },
      suspension: { energyJ: 0, prevPowerW: null, prevTimestampS: null, peakVoltageSessionV: null },
      engine: { energyJ: 0, prevPowerW: null, prevTimestampS: null, peakVoltageSessionV: null },
    };
    this.activeAlarmKeys = new Map<string, AlarmEvent>();
    this.eventLog = [];
    this.lastFrameTsS = null;
    this.lastValidChannelTsS = { teng: null, suspension: null, engine: null };
  }

  updateSettings(settings: CalculatorSettings): void {
    if (settings.capacitanceF !== undefined && settings.capacitanceF > 0) {
      this.capacitanceF = Number(settings.capacitanceF);
    }
    if (settings.maxIntegrationDtS !== undefined && settings.maxIntegrationDtS > 0) {
      this.maxIntegrationDtS = Number(settings.maxIntegrationDtS);
    }
    if (settings.sensorLossTimeoutS !== undefined && settings.sensorLossTimeoutS > 0) {
      this.sensorLossTimeoutS = Number(settings.sensorLossTimeoutS);
    }
    if (settings.thresholds !== undefined) {
      this.thresholds = settings.thresholds;
    }
  }

  get eventLogEntries(): AlarmEvent[] {
    return [...this.eventLog];
  }

  get sessionPeaksV(): Record<HarvesterChannel, OptionalNumber> {
    return {
      teng: this.channels.teng.peakVoltageSessionV,
      suspension: this.channels.suspension.peakVoltageSessionV,
      engine: this.channels.engine.peakVoltageSessionV,
    };
  }

  processFrame(frame: TelemetryFrame): TelemetryFrame {
    if (frame.data_origin === "standby_zero") {
      const sc = frame.storage.supercapacitor;
      sc.capacitance_f = this.capacitanceF;
      sc.stored_energy_j = 0.0;
      sc.power_w = 0.0;
      frame.storage.battery.power_w = 0.0;
      frame.totals.conditioned_power_w = 0.0;
      frame.totals.conditioned_energy_j = 0.0;
      frame.totals.power_basis = "conditioned_only";
      frame.gap_detected = false;
      frame.active_alarms = [];
      frame.system_status = frame.running ? "disconnected" : "paused";
      return frame;
    }

    const tsS = frame.monotonic_s;
    let anyGap = false;

    if (this.lastFrameTsS !== null) {
      if (tsS - this.lastFrameTsS > this.maxIntegrationDtS) {
        anyGap = true;
      }
    }
    this.lastFrameTsS = tsS;

    const condPowers: Partial<Record<HarvesterChannel, OptionalNumber>> = {};
    const condEnergies: Partial<Record<HarvesterChannel, OptionalNumber>> = {};

    for (const chName of CHANNELS) {
      const harv = frame.harvesters[chName];
      const st = this.channels[chName];

      if (harv.raw.peak_voltage_v !== null) {
        if (
          st.peakVoltageSessionV === null ||
          Math.abs(harv.raw.peak_voltage_v) > st.peakVoltageSessionV
        ) {
          st.peakVoltageSessionV = Math.abs(harv.raw.peak_voltage_v);
        }
      }

      const pW = computePowerW(harv.conditioned.voltage_v, harv.conditioned.current_a);
      harv.conditioned.power_w = pW !== null ? round(pW, 6) : null;

      const [updatedE, chGap] = integrateEnergyStepJ(
        st.energyJ,
        st.prevPowerW,
        pW,
        st.prevTimestampS,
        tsS,
        this.maxIntegrationDtS
      );
      if (chGap) anyGap = true;
      st.energyJ = updatedE;
      st.prevPowerW = pW;
      st.prevTimestampS = tsS;

      if (pW !== null || st.energyJ > 0.0) {
        harv.conditioned.energy_j = round(st.energyJ, 6);
        this.lastValidChannelTsS[chName] = tsS;
      } else {
        harv.conditioned.energy_j = null;
      }

      condPowers[chName] = pW;
      condEnergies[chName] = harv.conditioned.energy_j;
    }

    const totalP = computeTotalConditionedPowerW(
      condPowers.teng ?? null,
      condPowers.suspension ?? null,
      condPowers.engine ?? null
    );
    frame.totals.conditioned_power_w = totalP !== null ? round(totalP, 6) : null;
    const validE = CHANNELS.map((ch) => condEnergies[ch]).filter(
      (e): e is number => e !== null && e !== undefined
    );
    frame.totals.conditioned_energy_j =
      validE.length > 0 ? round(validE.reduce((sum, e) => sum + e, 0), 6) : null;
    frame.totals.power_basis = "conditioned_only";

    const sc = frame.storage.supercapacitor;
    sc.capacitance_f = this.capacitanceF;
    const scEnergy = computeSupercapEnergyJ(this.capacitanceF, sc.voltage_v);
    sc.stored_energy_j = scEnergy !== null ? round(scEnergy, 5) : null;
    const scPower = computePowerW(sc.voltage_v, sc.current_a);
    sc.power_w = scPower !== null ? round(scPower, 6) : null;

    const bat = frame.storage.battery;
    const batPower = computePowerW(bat.voltage_v, bat.current_a);
    bat.power_w = batPower !== null ? round(batPower, 6) : null;

    frame.gap_detected = anyGap;

    const activeAlarms = this.evaluateAlarms(frame);
    frame.active_alarms = activeAlarms;

    if (!frame.connected) {
      frame.system_status = "disconnected";
    } else if (!frame.running) {
      frame.system_status = "paused";
    } else if (activeAlarms.some((a) => a.severity === "critical")) {
      frame.system_status = "alarm";
    } else if (activeAlarms.some((a) => a.severity === "warning")) {
      frame.system_status = "warning";
    } else {
      frame.system_status = "ok";
    }

    return frame;
  }

  private evaluateAlarms(frame: TelemetryFrame): AlarmEvent[] {
    const th = this.thresholds;
    const tsMs = frame.timestamp_ms;
    const tsS = frame.monotonic_s;
    const triggered = new Map<string, TriggerInfo>();

    const checkHi = (
      key: string,
      val: OptionalNumber,
      limit: number,
      severity: AlarmSeverity,
      code: AlarmCode,
      channel: AlarmChannel,
      label: string,
      unit: string,
      useAbs = false
    ): void => {
      if (val === null) return;
      const cmpVal = useAbs ? Math.abs(val) : val;
      if (cmpVal > limit) {
        triggered.set(key, {
          severity,
          code,
          channel,
          message: `${label} exceeded (${val.toFixed(2)} ${unit} > ${limit.toFixed(2)} ${unit}, not validated)`,
          value: round(val, 4),
          threshold: limit,
          unit,
        });
      }
    };

    const h = frame.harvesters;
    checkHi(
      "teng_raw_ov",
      h.teng.raw.peak_voltage_v,
      th.teng_raw_overvoltage_v,
      "warning",
      "overvoltage",
      "teng",
      "DIV-TENG raw peak V",
      "V"
    );
    checkHi(
      "teng_cond_ov",
      h.teng.conditioned.voltage_v,
      th.teng_cond_overvoltage_v,
      "critical",
      "overvoltage",
      "teng",
      "DIV-TENG conditioned V",
      "V"
    );
    checkHi(
      "teng_cond_oc",
      h.teng.conditioned.current_a,
      th.teng_cond_overcurrent_a,
      "critical",
      "overcurrent",
      "teng",
      "DIV-TENG conditioned I",
      "A",
      true
    );
    checkHi(
      "susp_cond_ov",
      h.suspension.conditioned.voltage_v,
      th.suspension_cond_overvoltage_v,
      "critical",
      "overvoltage",
      "suspension",
      "Suspension conditioned V",
      "V"
    );
    checkHi(
      "susp_cond_oc",
      h.suspension.conditioned.current_a,
      th.suspension_cond_overcurrent_a,
      "critical",
      "overcurrent",
      "suspension",
      "Suspension conditioned I",
      "A",
      true
    );
    checkHi(
      "eng_cond_ov",
      h.engine.conditioned.voltage_v,
      th.engine_cond_overvoltage_v,
      "critical",
      "overvoltage",
      "engine",
      "Engine conditioned V",
      "V"
    );
    checkHi(
      "eng_cond_oc",
      h.engine.conditioned.current_a,
      th.engine_cond_overcurrent_a,
      "critical",
      "overcurrent",
      "engine",
      "Engine conditioned I",
      "A",
      true
    );

    const sc = frame.storage.supercapacitor;
    checkHi(
      "sc_ov",
      sc.voltage_v,
      th.supercap_overvoltage_v,
      "critical",
      "overvoltage",
      "supercap",
      "Supercapacitor V",
      "V"
    );
    checkHi(
      "sc_oc",
      sc.current_a,
      th.supercap_overcurrent_a,
      "warning",
      "overcurrent",
      "supercap",
      "Supercapacitor |I|",
      "A",
      true
    );

    const bat = frame.storage.battery;
    checkHi(
      "bat_ov",
      bat.voltage_v,
      th.battery_overvoltage_v,
      "critical",
      "overvoltage",
      "battery",
      "Battery V",
      "V"
    );
    checkHi(
      "bat_oc",
      bat.current_a,
      th.battery_overcurrent_a,
      "warning",
      "overcurrent",
      "battery",
      "Battery |I|",
      "A",
      true
    );
    checkHi(
      "bat_ht",
      bat.temperature_c,
      th.battery_high_temp_c,
      "critical",
      "high_temperature",
      "battery",
      "Battery temp",
      "°C"
    );

    checkHi(
      "eng_ht",
      frame.mechanical.engine.temperature_c,
      th.engine_high_temp_c,
      "critical",
      "high_temperature",
      "engine",
      "Engine temp",
      "°C"
    );

    for (const chName of CHANNELS) {
      const harv = h[chName];
      const lastValid = this.lastValidChannelTsS[chName];
      const missingData =
        harv.conditioned.voltage_v === null &&
        harv.conditioned.current_a === null &&
        harv.raw.peak_voltage_v === null;
      const timedOut =
        lastValid !== null && tsS - lastValid > this.sensorLossTimeoutS && missingData;
      if (!harv.sensor_ok || missingData || timedOut) {
        triggered.set(`${chName}_sensor_loss`, {
          severity: "warning",
          code: "sensor_loss",
          channel: chName,
          message: `${harv.label}: sensor data missing or timed out`,
          value: null,
          threshold: null,
          unit: null,
        });
      }
    }

    for (const key of Array.from(this.activeAlarmKeys.keys())) {
      if (!triggered.has(key)) {
        const cleared = this.activeAlarmKeys.get(key);
        this.activeAlarmKeys.delete(key);
        if (cleared) {
          this.pushEvent({
            id: shortId(),
            timestamp_ms: tsMs,
            severity: "info",
            code: cleared.code,
            channel: cleared.channel,
            message: `CLEARED: ${cleared.message}`,
            value: cleared.value,
            threshold: cleared.threshold,
            unit: cleared.unit,
            threshold_validated: this.thresholds.validated,
            active: false,
          });
        }
      }
    }

    for (const [key, info] of triggered) {
      const existing = this.activeAlarmKeys.get(key);
      if (!existing) {
        const evt: AlarmEvent = {
          id: shortId(),
          timestamp_ms: tsMs,
          severity: info.severity,
          code: info.code,
          channel: info.channel,
          message: info.message,
          value: info.value,
          threshold: info.threshold,
          unit: info.unit,
          threshold_validated: this.thresholds.validated,
          active: true,
        };
        this.activeAlarmKeys.set(key, evt);
        this.pushEvent(evt);
      } else {
        this.activeAlarmKeys.set(key, {
          ...existing,
          value: info.value,
          threshold: info.threshold,
          message: info.message,
          timestamp_ms: tsMs,
        });
      }
    }

    return Array.from(this.activeAlarmKeys.values());
  }

  private pushEvent(evt: AlarmEvent): void {
    this.eventLog.unshift(evt);
    if (this.eventLog.length > this.maxEventLog) {
      this.eventLog.length = this.maxEventLog;
    }
  }
}
