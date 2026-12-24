import React from "react";
import { BatteryCharging, Gauge, Zap } from "lucide-react";
import { TelemetryFrame } from "../types/telemetry";
import { fmtNum, fmtSignedCurrent } from "../utils/format";
import { EnergyFlowDiagram } from "./EnergyFlowDiagram";

interface StorageCenterProps {
  frame: TelemetryFrame | null;
}

export const StorageCenter: React.FC<StorageCenterProps> = ({ frame }) => {
  const sc = frame?.storage.supercapacitor;
  const bat = frame?.storage.battery;
  const scI = fmtSignedCurrent(sc?.current_a ?? null, 3);
  const batI = fmtSignedCurrent(bat?.current_a ?? null, 3);

  return (
    <section className="panel" style={{ flex: 1 }}>
      <div className="panel-header">
        <span className="panel-title">
          <Zap size={15} color="#047857" /> Energy Flow &amp; Managed Storage
        </span>
        <span className="tag-badge cond">Totals: Conditioned Only</span>
      </div>

      <EnergyFlowDiagram frame={frame} />

      <div className="storage-grid">
        {/* Supercapacitor */}
        <div className="storage-card">
          <div className="panel-header" style={{ paddingBottom: 3 }}>
            <span className="panel-title" style={{ color: "var(--color-cond)" }}>
              <Gauge size={14} /> Supercapacitor
            </span>
            <span className="tag-badge cond">C={fmtNum(sc?.capacitance_f, 1)} F</span>
          </div>
          <div className="metrics-grid-2">
            <div className="metric-cell">
              <span className="lbl">Voltage</span>
              <span className="val tabular">
                {fmtNum(sc?.voltage_v, 2)}
                <span className="unit">V</span>
              </span>
            </div>
            <div className="metric-cell">
              <span className="lbl">Current ({scI.flowLabel})</span>
              <span className="val tabular">
                {scI.text}
                <span className="unit">A</span>
              </span>
            </div>
          </div>
          <div className="metric-cell">
            <span className="lbl">Stored Energy (0.5 × C × V²)</span>
            <span className="val tabular" style={{ color: "var(--color-cond)" }}>
              {fmtNum(sc?.stored_energy_j, 2)}
              <span className="unit">J</span>
            </span>
          </div>
        </div>

        {/* Totals */}
        <div className="storage-card totals">
          <div className="panel-header" style={{ paddingBottom: 3 }}>
            <span className="panel-title" style={{ color: "var(--color-cond)" }}>
              <Zap size={14} /> System Totals
            </span>
            <span className="tag-badge cond">COND</span>
          </div>
          <div className="metric-cell" style={{ background: "rgba(5,150,105,0.05)", borderColor: "rgba(5,150,105,0.3)" }}>
            <span className="lbl">Total Conditioned Power</span>
            <span className="big-readout tabular" style={{ color: "var(--color-cond)" }}>
              {fmtNum(frame?.totals.conditioned_power_w, 3)}
              <span className="kpi-unit">W</span>
            </span>
          </div>
          <div className="metric-cell">
            <span className="lbl">Total Conditioned Energy (∫P dt)</span>
            <span className="val tabular">
              {fmtNum(frame?.totals.conditioned_energy_j, 3)}
              <span className="unit">J</span>
            </span>
          </div>
        </div>

        {/* Battery */}
        <div className="storage-card">
          <div className="panel-header" style={{ paddingBottom: 3 }}>
            <span className="panel-title" style={{ color: "var(--color-bat)" }}>
              <BatteryCharging size={14} /> Battery
            </span>
            <span className="tag-badge raw">Isolated</span>
          </div>
          <div className="metrics-grid-2">
            <div className="metric-cell">
              <span className="lbl">Voltage</span>
              <span className="val tabular">
                {fmtNum(bat?.voltage_v, 2)}
                <span className="unit">V</span>
              </span>
            </div>
            <div className="metric-cell">
              <span className="lbl">Current ({batI.flowLabel})</span>
              <span className="val tabular">
                {batI.text}
                <span className="unit">A</span>
              </span>
            </div>
            <div className="metric-cell">
              <span className="lbl">Temp</span>
              <span className="val tabular">
                {fmtNum(bat?.temperature_c, 1)}
                <span className="unit">°C</span>
              </span>
            </div>
            <div className="metric-cell">
              <span className="lbl">SOC</span>
              <span className="val tabular" style={{ color: bat?.soc_pct === null || bat?.soc_pct === undefined ? "var(--text-muted)" : "var(--color-bat)" }}>
                {bat?.soc_pct !== null && bat?.soc_pct !== undefined
                  ? `${bat.soc_pct.toFixed(1)}`
                  : "N/A"}
                {bat?.soc_pct !== null && bat?.soc_pct !== undefined && (
                  <span className="unit">%</span>
                )}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="sign-legend">
        <span>Sign convention: <strong>+I / +P</strong> = Charging storage / sourcing into bus · <strong>−I / −P</strong> = Discharging storage</span>
        <span>Gap skip: {frame?.gap_detected ? "GAP DETECTED (E paused)" : "OK (continuous timestamps)"}</span>
      </div>
    </section>
  );
};
