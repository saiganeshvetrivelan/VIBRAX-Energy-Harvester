import React from "react";
import { X, AlertOctagon, AlertTriangle, Info } from "lucide-react";
import { AlarmEvent } from "../types/telemetry";
import { fmtTime } from "../utils/format";

interface AlarmDrawerProps {
  open: boolean;
  onClose: () => void;
  active: AlarmEvent[];
  events: AlarmEvent[];
}

export const AlarmDrawer: React.FC<AlarmDrawerProps> = ({
  open,
  onClose,
  active,
  events,
}) => {
  if (!open) return null;

  const renderIcon = (sev: AlarmEvent["severity"]) => {
    if (sev === "critical") return <AlertOctagon size={13} color="#dc2626" />;
    if (sev === "warning") return <AlertTriangle size={13} color="#d97706" />;
    return <Info size={13} color="#0284c7" />;
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <strong style={{ fontSize: 13 }}>Alarms &amp; Event Log</strong>
          <button className="btn" onClick={onClose}>
            <X size={14} /> Close
          </button>
        </div>

        <div className="modal-body">
          <div className="section-note">
            All alarm thresholds are editable placeholders marked <strong>NOT VALIDATED</strong>.
            Electrical protection is performed in hardware — this dashboard only monitors.
          </div>

          <div>
            <div className="panel-title" style={{ marginBottom: 6 }}>
              Active Alarms ({active.length})
            </div>
            {active.length === 0 ? (
              <div style={{ color: "#64748b", fontSize: 12 }}>No active alarms.</div>
            ) : (
              <div className="alarm-list">
                {active.map((a) => (
                  <div key={a.id} className={`alarm-item ${a.severity}`}>
                    <div className="alarm-meta">
                      <span style={{ display: "flex", alignItems: "center", gap: 5, fontWeight: 700 }}>
                        {renderIcon(a.severity)} {a.severity.toUpperCase()} · {a.channel.toUpperCase()} · {a.code.toUpperCase()}
                      </span>
                      <span className="tabular">{fmtTime(a.timestamp_ms)}</span>
                    </div>
                    <div style={{ fontSize: 11.5 }}>{a.message}</div>
                    {!a.threshold_validated && a.threshold !== null && (
                      <div>
                        <span className="tag-badge nv">Threshold Not Validated</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <div className="panel-title" style={{ marginBottom: 6 }}>
              Event Log ({events.length})
            </div>
            {events.length === 0 ? (
              <div style={{ color: "#64748b", fontSize: 12 }}>No events recorded yet.</div>
            ) : (
              <div className="alarm-list">
                {events.map((a) => (
                  <div key={a.id} className={`alarm-item ${a.severity}`}>
                    <div className="alarm-meta">
                      <span style={{ display: "flex", alignItems: "center", gap: 5, fontWeight: 700 }}>
                        {renderIcon(a.severity)} {a.channel.toUpperCase()} · {a.code.toUpperCase()}
                      </span>
                      <span className="tabular">{fmtTime(a.timestamp_ms)}</span>
                    </div>
                    <div style={{ fontSize: 11.5 }}>{a.message}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
