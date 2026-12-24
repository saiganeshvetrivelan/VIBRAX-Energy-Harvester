import React, { useEffect, useState } from "react";
import { X, Save, RefreshCw } from "lucide-react";
import { AppStateResponse, DataSourceType, ThresholdConfig } from "../types/telemetry";
import type { BackendMode } from "../services/backend";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  backendMode: BackendMode | null;
  appState: AppStateResponse | null;
  serialPorts: string[];
  onRefreshPorts: () => void;
  onSaveSettings: (payload: Record<string, unknown>) => Promise<void>;
  onSwitchSource: (
    sourceType: DataSourceType,
    options: { serial_port?: string; baudrate?: number; csv_path?: string; scenario?: string }
  ) => Promise<void>;
  onUploadCsv: (file: File) => Promise<void>;
}

const THRESHOLD_LABELS: Array<{ key: keyof ThresholdConfig; label: string; unit: string }> = [
  { key: "teng_raw_overvoltage_v", label: "TENG Raw Overvoltage", unit: "V" },
  { key: "teng_cond_overvoltage_v", label: "TENG Cond Overvoltage", unit: "V" },
  { key: "teng_cond_overcurrent_a", label: "TENG Cond Overcurrent", unit: "A" },
  { key: "suspension_cond_overvoltage_v", label: "Suspension Cond Overvoltage", unit: "V" },
  { key: "suspension_cond_overcurrent_a", label: "Suspension Cond Overcurrent", unit: "A" },
  { key: "engine_cond_overvoltage_v", label: "Engine Cond Overvoltage", unit: "V" },
  { key: "engine_cond_overcurrent_a", label: "Engine Cond Overcurrent", unit: "A" },
  { key: "supercap_overvoltage_v", label: "Supercap Overvoltage", unit: "V" },
  { key: "supercap_overcurrent_a", label: "Supercap Overcurrent", unit: "A" },
  { key: "battery_overvoltage_v", label: "Battery Overvoltage", unit: "V" },
  { key: "battery_overcurrent_a", label: "Battery Overcurrent", unit: "A" },
  { key: "battery_high_temp_c", label: "Battery High Temp", unit: "°C" },
  { key: "engine_high_temp_c", label: "Engine High Temp", unit: "°C" },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  backendMode,
  appState,
  serialPorts,
  onRefreshPorts,
  onSaveSettings,
  onSwitchSource,
  onUploadCsv,
}) => {
  const embedded = backendMode === "embedded";
  const [capacitance, setCapacitance] = useState("10");
  const [tengFs, setTengFs] = useState("2000");
  const [suspFs, setSuspFs] = useState("500");
  const [engFs, setEngFs] = useState("1000");
  const [serialPort, setSerialPort] = useState("");
  const [baudrate, setBaudrate] = useState("115200");
  const [loggingEnabled, setLoggingEnabled] = useState(true);
  const [sourceChoice, setSourceChoice] = useState<DataSourceType>("serial");
  const [thresholds, setThresholds] = useState<Record<string, string>>({});
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !appState) return;
    setCapacitance(String(appState.capacitance_f));
    setTengFs(String(appState.sample_rates_hz.teng ?? 2000));
    setSuspFs(String(appState.sample_rates_hz.suspension ?? 500));
    setEngFs(String(appState.sample_rates_hz.engine ?? 1000));
    setSerialPort(appState.serial.port || "");
    setBaudrate(String(appState.serial.baudrate || 115200));
    setLoggingEnabled(appState.logging_enabled);
    setSourceChoice(
      appState.source.source_type === "csv_replay"
        ? "csv_replay"
        : appState.source.source_type === "simulation"
        ? "simulation"
        : "serial"
    );
    const thMap: Record<string, string> = {};
    for (const item of THRESHOLD_LABELS) {
      thMap[item.key] = String(appState.thresholds[item.key] ?? "");
    }
    setThresholds(thMap);
    setStatusMsg(null);
    setErrMsg(null);
  }, [open, appState]);

  if (!open) return null;

  const handleSave = async () => {
    setErrMsg(null);
    setStatusMsg(null);
    try {
      const thPayload: Record<string, number> = {};
      for (const item of THRESHOLD_LABELS) {
        const num = Number(thresholds[item.key]);
        if (!Number.isFinite(num)) throw new Error(`Invalid number for ${item.label}`);
        thPayload[item.key] = num;
      }
      await onSaveSettings({
        supercap_capacitance_f: Number(capacitance),
        sample_rates_hz: {
          teng: Number(tengFs),
          suspension: Number(suspFs),
          engine: Number(engFs),
        },
        serial_port: serialPort,
        serial_baudrate: Number(baudrate),
        logging_enabled: loggingEnabled,
        thresholds: thPayload,
      });
      setStatusMsg("Settings saved.");
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const handleApplySource = async () => {
    setErrMsg(null);
    setStatusMsg(null);
    if (embedded && sourceChoice !== "simulation") {
      setErrMsg("Only the built-in simulation is available in the hosted demo.");
      return;
    }
    try {
      await onSwitchSource(sourceChoice, {
        serial_port: serialPort,
        baudrate: Number(baudrate),
      });
      setStatusMsg(`Switched data source to ${sourceChoice}.`);
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <strong style={{ fontSize: 13 }}>Dashboard Settings</strong>
          <button className="btn" onClick={onClose}>
            <X size={14} /> Close
          </button>
        </div>

        <div className="modal-body">
          {errMsg && <div className="error-note">{errMsg}</div>}
          {statusMsg && <div className="section-note" style={{ color: "#166534", borderColor: "#86efac", background: "#f0fdf4" }}>{statusMsg}</div>}

          {/* Data Source Selection */}
          <div>
            <div className="panel-title" style={{ marginBottom: 8 }}>Data Source</div>
            <div className="field-grid">
              <div className="field">
                <label>Active Source</label>
                <select
                  value={sourceChoice}
                  onChange={(e) => setSourceChoice(e.target.value as DataSourceType)}
                >
                  <option value="simulation">Built-in Simulation (Prototype Demo)</option>
                  <option value="serial" disabled={embedded}>
                    Serial Hardware (NDJSON via pyserial)
                  </option>
                  <option value="csv_replay" disabled={embedded}>
                    CSV Replay (measured CSV recording)
                  </option>
                </select>
              </div>
              <div className="field" style={{ justifyContent: "flex-end" }}>
                <button
                  className="btn active"
                  onClick={handleApplySource}
                  disabled={embedded && sourceChoice !== "simulation"}
                >
                  {sourceChoice === "serial"
                    ? serialPort
                      ? "Connect Serial Port"
                      : "Disconnect (Standby Zero)"
                    : sourceChoice === "simulation"
                    ? "Run Simulation (Prototype Demo)"
                    : "Apply CSV Replay"}
                </button>
              </div>
            </div>

            {embedded && (
              <div className="section-note" style={{ marginTop: 8 }}>
                Hosted GitHub Pages demo: the prototype simulation runs entirely in your browser,
                so the dashboard, controls, settings, alarms, and CSV export work without a server.
                Serial Hardware and CSV Replay require running the local FastAPI backend.
              </div>
            )}

            {sourceChoice === "simulation" && (
              <div className="section-note" style={{ marginTop: 8 }}>
                Prototype demo mode generates synthetic waveforms locally in slow motion
                (0.1× speed) so changes are easy to observe. Every frame is tagged simulated
                and is not measured sensor data.
              </div>
            )}

            {appState?.source.error && (
              <div className="section-note" style={{ marginTop: 8 }}>
                Status: {appState.source.error}
              </div>
            )}

            {sourceChoice === "csv_replay" && (
              <div className="field" style={{ marginTop: 8 }}>
                <label>Upload CSV File for Replay</label>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    setErrMsg(null);
                    try {
                      await onUploadCsv(f);
                      setStatusMsg(`Loaded CSV replay: ${f.name}`);
                    } catch (err) {
                      setErrMsg(err instanceof Error ? err.message : String(err));
                    }
                  }}
                />
              </div>
            )}
          </div>

          {/* Serial Settings */}
          <div>
            <div className="panel-title" style={{ marginBottom: 8 }}>
              Serial Port (Microcontroller / DAQ)
            </div>
            {embedded && (
              <div className="section-note" style={{ marginBottom: 8 }}>
                Serial hardware is unavailable in the hosted demo. Run the local backend to connect
                a DAQ.
              </div>
            )}
            <div className="field-grid">
              <div className="field">
                <label>COM / TTY Port</label>
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    style={{ flex: 1 }}
                    value={serialPort}
                    placeholder="e.g. COM3 or /dev/ttyUSB0"
                    list="serial-port-options"
                    disabled={embedded}
                    onChange={(e) => setSerialPort(e.target.value)}
                  />
                  <datalist id="serial-port-options">
                    {serialPorts.map((p) => (
                      <option key={p} value={p} />
                    ))}
                  </datalist>
                  <button
                    className="btn"
                    onClick={onRefreshPorts}
                    title="Refresh serial ports"
                    disabled={embedded}
                  >
                    <RefreshCw size={12} />
                  </button>
                </div>
              </div>
              <div className="field">
                <label>Baudrate</label>
                <select
                  value={baudrate}
                  disabled={embedded}
                  onChange={(e) => setBaudrate(e.target.value)}
                >
                  <option value="9600">9600</option>
                  <option value="57600">57600</option>
                  <option value="115200">115200</option>
                  <option value="230400">230400</option>
                  <option value="460800">460800</option>
                  <option value="921600">921600</option>
                </select>
              </div>
            </div>
          </div>

          {/* Capacitance & Sample Rates */}
          <div>
            <div className="panel-title" style={{ marginBottom: 8 }}>
              Storage &amp; Sampling Parameters
            </div>
            <div className="field-grid">
              <div className="field">
                <label>Supercapacitor Capacitance C (F)</label>
                <input type="number" step="0.1" min="0.01" value={capacitance} onChange={(e) => setCapacitance(e.target.value)} />
              </div>
              <div className="field">
                <label>Session Data Logging</label>
                <select value={loggingEnabled ? "on" : "off"} onChange={(e) => setLoggingEnabled(e.target.value === "on")}>
                  <option value="on">Enabled (record frames for CSV export)</option>
                  <option value="off">Disabled</option>
                </select>
              </div>
              <div className="field">
                <label>TENG Sample Rate (Hz)</label>
                <input type="number" step="100" min="100" value={tengFs} onChange={(e) => setTengFs(e.target.value)} />
              </div>
              <div className="field">
                <label>Suspension Sample Rate (Hz)</label>
                <input type="number" step="50" min="50" value={suspFs} onChange={(e) => setSuspFs(e.target.value)} />
              </div>
              <div className="field">
                <label>Engine Sample Rate (Hz)</label>
                <input type="number" step="50" min="50" value={engFs} onChange={(e) => setEngFs(e.target.value)} />
              </div>
            </div>
          </div>

          {/* Thresholds */}
          <div>
            <div className="panel-title" style={{ marginBottom: 6 }}>
              Alarm Thresholds <span className="tag-badge nv">Not Validated</span>
            </div>
            <div className="section-note" style={{ marginBottom: 8 }}>
              Editable placeholder values only. Not validated for hardware protection.
            </div>
            <div className="field-grid">
              {THRESHOLD_LABELS.map((item) => (
                <div className="field" key={item.key}>
                  <label>
                    {item.label} ({item.unit})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={thresholds[item.key] ?? ""}
                    onChange={(e) =>
                      setThresholds((prev) => ({ ...prev, [item.key]: e.target.value }))
                    }
                  />
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={handleSave}>
            <Save size={13} /> Save Settings
          </button>
        </div>
      </div>
    </div>
  );
};
