import React from "react";
import { HarvesterTelemetry } from "../types/telemetry";
import { fmtNum } from "../utils/format";
import { StatusPill } from "./StatusPill";

interface GeneratorCardProps {
  harvester: HarvesterTelemetry | null;
  title: string;
  subtitle: string;
  color: string;
  sessionPeakV: number | null;
  isStandby?: boolean;
}

export const GeneratorCard: React.FC<GeneratorCardProps> = ({
  harvester,
  title,
  subtitle,
  color,
  sessionPeakV,
  isStandby = false,
}) => {
  const sensorOk = harvester?.sensor_ok ?? false;
  const active = harvester?.conditioned.active ?? null;

  const pill = isStandby
    ? { variant: "muted" as const, icon: "offline" as const, label: "STANDBY" }
    : !harvester || !sensorOk
    ? { variant: "warning" as const, icon: "warn" as const, label: "NO SENSOR" }
    : active
    ? { variant: "ok" as const, icon: "active" as const, label: "GENERATING" }
    : { variant: "muted" as const, icon: "pause" as const, label: "IDLE" };

  return (
    <section className="gen-card" style={{ borderLeftColor: color }}>
      <div className="panel-header" style={{ paddingBottom: 4 }}>
        <div>
          <div className="panel-title" style={{ color }}>
            <span>{title}</span>
          </div>
          <div className="gen-sub">{subtitle}</div>
        </div>
        <StatusPill {...pill} />
      </div>

      <div className="metrics-grid-2">
        <div className="metric-cell">
          <span className="lbl">
            Voltage <span className="tag-badge cond">COND</span>
          </span>
          <span className="val tabular">
            {fmtNum(harvester?.conditioned.voltage_v, 2)}
            <span className="unit">V</span>
          </span>
        </div>

        <div className="metric-cell">
          <span className="lbl">
            Current <span className="tag-badge cond">COND</span>
          </span>
          <span className="val tabular">
            {fmtNum(harvester?.conditioned.current_a, 3)}
            <span className="unit">A</span>
          </span>
        </div>

        <div className="metric-cell">
          <span className="lbl">
            Power <span className="tag-badge cond">COND</span>
          </span>
          <span className="val tabular" style={{ color: "var(--color-cond)" }}>
            {fmtNum(harvester?.conditioned.power_w, 3)}
            <span className="unit">W</span>
          </span>
        </div>

        <div className="metric-cell">
          <span className="lbl">
            Energy <span className="tag-badge cond">COND</span>
          </span>
          <span className="val tabular">
            {fmtNum(harvester?.conditioned.energy_j, 3)}
            <span className="unit">J</span>
          </span>
        </div>

        <div className="metric-cell">
          <span className="lbl">
            Block Peak <span className="tag-badge raw">RAW</span>
          </span>
          <span className="val tabular" style={{ color }}>
            {fmtNum(harvester?.raw.peak_voltage_v, 2)}
            <span className="unit">V</span>
          </span>
        </div>

        <div className="metric-cell">
          <span className="lbl">
            Session Peak <span className="tag-badge raw">RAW</span>
          </span>
          <span className="val tabular">
            {fmtNum(sessionPeakV, 2)}
            <span className="unit">V</span>
          </span>
        </div>
      </div>
    </section>
  );
};
