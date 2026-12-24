import React from "react";
import { ArrowDown, ArrowUp, Minus, Activity } from "lucide-react";
import { TelemetryFrame } from "../types/telemetry";
import { fmtNum, GENERATOR_COLORS } from "../utils/format";
import { StatusPill } from "./StatusPill";

interface KinematicsPanelProps {
  frame: TelemetryFrame | null;
}

const INTENSITY_LEVELS = ["none", "low", "moderate", "high", "severe"] as const;
const INTENSITY_COLORS = ["#cbd5e1", "#16a34a", "#ca8a04", "#ea580c", "#dc2626"];

export const KinematicsPanel: React.FC<KinematicsPanelProps> = ({ frame }) => {
  const ch = frame?.mechanical.chassis;
  const su = frame?.mechanical.suspension;
  const en = frame?.mechanical.engine;

  const intensityIdx = ch?.intensity_label
    ? INTENSITY_LEVELS.indexOf(ch.intensity_label)
    : -1;

  const suspState = su?.state ?? "unknown";
  const SuspIcon =
    suspState === "compression"
      ? ArrowDown
      : suspState === "rebound"
      ? ArrowUp
      : Minus;

  return (
    <aside className="col-stack">
      {/* Chassis */}
      <section className="kin-card" style={{ borderTop: `2px solid ${GENERATOR_COLORS.teng}` }}>
        <div className="panel-header" style={{ paddingBottom: 4 }}>
          <span className="panel-title" style={{ color: GENERATOR_COLORS.teng }}>
            <Activity size={14} /> Chassis Vibration
          </span>
          <StatusPill
            variant={
              intensityIdx >= 3
                ? "alarm"
                : intensityIdx === 2
                ? "warning"
                : intensityIdx >= 0
                ? "ok"
                : "muted"
            }
            label={ch?.intensity_label ? ch.intensity_label.toUpperCase() : "N/A"}
          />
        </div>
        <div className="metrics-grid-2">
          <div className="metric-cell">
            <span className="lbl">Acceleration</span>
            <span className="val tabular">
              {fmtNum(ch?.acceleration_ms2, 2)}
              <span className="unit">m/s²</span>
            </span>
          </div>
          <div className="metric-cell">
            <span className="lbl">Amplitude</span>
            <span className="val tabular">
              {fmtNum(ch?.amplitude_mm, 2)}
              <span className="unit">mm</span>
            </span>
          </div>
          <div className="metric-cell">
            <span className="lbl">Frequency</span>
            <span className="val tabular">
              {fmtNum(ch?.frequency_hz, 2)}
              <span className="unit">Hz</span>
            </span>
          </div>
          <div className="metric-cell">
            <span className="lbl">Intensity</span>
            <div className="intensity-bar" style={{ marginTop: 6 }}>
              {INTENSITY_LEVELS.map((lvl, idx) => (
                <div
                  key={lvl}
                  className="intensity-seg"
                  style={{
                    background:
                      intensityIdx >= idx && intensityIdx > 0
                        ? INTENSITY_COLORS[intensityIdx]
                        : undefined,
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Suspension */}
      <section className="kin-card" style={{ borderTop: `2px solid ${GENERATOR_COLORS.suspension}` }}>
        <div className="panel-header" style={{ paddingBottom: 4 }}>
          <span className="panel-title" style={{ color: GENERATOR_COLORS.suspension }}>
            <Activity size={14} /> Suspension Dynamics
          </span>
          <span className="status-pill info">
            <SuspIcon size={12} />
            <span>{suspState === "unknown" ? "N/A" : suspState.toUpperCase()}</span>
          </span>
        </div>
        <div className="metrics-grid-2">
          <div className="metric-cell">
            <span className="lbl">Displacement</span>
            <span className="val tabular">
              {fmtNum(su?.displacement_mm, 2)}
              <span className="unit">mm</span>
            </span>
          </div>
          <div className="metric-cell">
            <span className="lbl">Velocity</span>
            <span className="val tabular">
              {fmtNum(su?.velocity_ms, 3)}
              <span className="unit">m/s</span>
            </span>
          </div>
        </div>
        <div className="metric-cell">
          <span className="lbl">Stroke Direction</span>
          <span className="val" style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <SuspIcon size={14} color={GENERATOR_COLORS.suspension} />
            {suspState === "compression"
              ? "COMPRESSION (+v)"
              : suspState === "rebound"
              ? "REBOUND (−v)"
              : suspState === "neutral"
              ? "NEUTRAL (≈0)"
              : "N/A"}
          </span>
        </div>
      </section>

      {/* Engine */}
      <section className="kin-card" style={{ borderTop: `2px solid ${GENERATOR_COLORS.engine}` }}>
        <div className="panel-header" style={{ paddingBottom: 4 }}>
          <span className="panel-title" style={{ color: GENERATOR_COLORS.engine }}>
            <Activity size={14} /> Engine Vibration
          </span>
          <span className="tag-badge raw">Spring-Mass</span>
        </div>
        <div className="metrics-grid-2">
          <div className="metric-cell">
            <span className="lbl">Acceleration</span>
            <span className="val tabular">
              {fmtNum(en?.acceleration_ms2, 2)}
              <span className="unit">m/s²</span>
            </span>
          </div>
          <div className="metric-cell">
            <span className="lbl">Frequency</span>
            <span className="val tabular">
              {fmtNum(en?.frequency_hz, 1)}
              <span className="unit">Hz</span>
            </span>
          </div>
          <div className="metric-cell">
            <span className="lbl">Temperature</span>
            <span className="val tabular">
              {fmtNum(en?.temperature_c, 1)}
              <span className="unit">°C</span>
            </span>
          </div>
          <div className="metric-cell">
            <span className="lbl">Harv. Disp.</span>
            <span className="val tabular">
              {fmtNum(en?.harvester_displacement_mm, 3)}
              <span className="unit">mm</span>
            </span>
          </div>
        </div>
      </section>
    </aside>
  );
};
