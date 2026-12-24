import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bell,
  Download,
  FlaskConical,
  Globe,
  Pause,
  Play,
  Plug,
  RotateCcw,
  Settings,
  ShieldAlert,
} from "lucide-react";
import {
  AlarmEvent,
  AppStateResponse,
  DataSourceType,
  TelemetryFrame,
} from "./types/telemetry";
import { GENERATOR_COLORS } from "./utils/format";
import { TopBar } from "./components/TopBar";
import { GeneratorCard } from "./components/GeneratorCard";
import { StorageCenter } from "./components/StorageCenter";
import { KinematicsPanel } from "./components/KinematicsPanel";
import { AlarmDrawer } from "./components/AlarmDrawer";
import { SettingsModal } from "./components/SettingsModal";
import type { BackendMode } from "./services/backend";
import {
  control,
  downloadCsv,
  getAlarms,
  getSerialPorts,
  getState,
  resolveBackend,
  saveSettings,
  selectSource,
  subscribeTelemetry,
  uploadCsv,
} from "./services/backend";

export const App: React.FC = () => {
  const [frame, setFrame] = useState<TelemetryFrame | null>(null);
  const [appState, setAppState] = useState<AppStateResponse | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [running, setRunning] = useState(true);
  const [sessionPeaks, setSessionPeaks] = useState<Record<"teng" | "suspension" | "engine", number | null>>({
    teng: 0,
    suspension: 0,
    engine: 0,
  });
  const [logRows, setLogRows] = useState(0);

  // Drawers & Modals
  const [alarmOpen, setAlarmOpen] = useState(false);
  const [alarmEvents, setAlarmEvents] = useState<AlarmEvent[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [serialPorts, setSerialPorts] = useState<string[]>([]);
  const [backendMode, setBackendMode] = useState<BackendMode | null>(null);

  const fetchState = useCallback(async () => {
    try {
      const data = await getState();
      setAppState(data);
      setRunning(data.running);
      setLogRows(data.log_rows);
    } catch {
      // Backend may still be starting
    }
  }, []);

  const fetchAlarms = useCallback(async () => {
    try {
      const data = await getAlarms();
      setAlarmEvents(data.events ?? []);
    } catch {
      // ignore
    }
  }, []);

  const fetchSerialPorts = useCallback(async () => {
    try {
      const data = await getSerialPorts();
      setSerialPorts(data.ports ?? []);
    } catch {
      setSerialPorts([]);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    resolveBackend().then((info) => {
      if (alive) setBackendMode(info.mode);
    });
    fetchState();
    fetchAlarms();
    fetchSerialPorts();
    return () => {
      alive = false;
    };
  }, [fetchState, fetchAlarms, fetchSerialPorts]);

  // Live telemetry stream: backend WebSocket when available, in-browser simulation otherwise
  useEffect(() => {
    return subscribeTelemetry({
      onMessage: (msg) => {
        if (msg.type !== "telemetry") return;
        const f = msg.frame;
        setFrame(f);
        setRunning(f.running);
        setSessionPeaks(msg.session_peaks_v);
        setLogRows(msg.log_rows);
      },
      onStatus: (connected) => setWsConnected(connected),
    });
  }, []);

  const handleStart = async () => {
    await control("start");
    setRunning(true);
    fetchState();
  };

  const handlePause = async () => {
    await control("pause");
    setRunning(false);
    fetchState();
  };

  const handleResetConfirm = async () => {
    await control("reset");
    setSessionPeaks({ teng: 0, suspension: 0, engine: 0 });
    setAlarmEvents([]);
    setLogRows(0);
    setResetConfirmOpen(false);
    fetchState();
  };

  const handleSaveSettings = async (payload: Record<string, unknown>) => {
    await saveSettings(payload);
    await fetchState();
  };

  const handleSwitchSource = async (
    sourceType: DataSourceType,
    options: { serial_port?: string; baudrate?: number; csv_path?: string }
  ) => {
    await selectSource(sourceType, options);
    await fetchState();
  };

  const handleUploadCsv = async (file: File) => {
    await uploadCsv(file);
    await fetchState();
  };

  const handleExportCsv = async () => {
    try {
      await downloadCsv();
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
  };

  const handleOpenAlarms = () => {
    fetchAlarms();
    setAlarmOpen(true);
  };

  const handleRunSimulation = async () => {
    try {
      await handleSwitchSource("simulation", {});
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
  };

  const handleOpenSettings = () => {
    fetchState();
    fetchSerialPorts();
    setSettingsOpen(true);
  };

  const activeAlarms = frame?.active_alarms ?? [];
  const dataOrigin = frame?.data_origin ?? (appState?.source.data_origin ?? "standby_zero");
  const isStandby = dataOrigin === "standby_zero";
  const isSimulated = dataOrigin === "simulated";
  const isReplayed = dataOrigin === "replayed_measured";

  const bannerClass = isStandby
    ? "standby"
    : isSimulated
    ? "simulated"
    : isReplayed
    ? "replayed"
    : "measured";
  const bannerText = isStandby
    ? "AWAITING HARDWARE SENSOR — STANDBY ZERO VALUES (NOT MEASURED)"
    : isSimulated
    ? "SIMULATION — PROTOTYPE DEMO DATA (NOT MEASURED)"
    : isReplayed
    ? "CSV REPLAY — MEASURED DATA"
    : "LIVE MEASURED DATA — SERIAL HARDWARE";

  return (
    <div className="hmi-shell">
      {/* Row 1: Hardware Connection / Origin Banner + Controls */}
      <div className="banner-row">
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div className={`origin-banner ${bannerClass}`} role="status">
            <AlertTriangle size={13} />
            <span>{bannerText}</span>
          </div>
          <span className="monitor-note">
            <ShieldAlert size={13} color="#64748b" />
            Monitor only — electrical protection is handled in hardware
          </span>
          {backendMode === "embedded" && (
            <span className="monitor-note">
              <Globe size={13} color="#64748b" />
              Hosted demo — in-browser simulation only (no backend or hardware link)
            </span>
          )}
        </div>

        <div className="toolbar">
          {!isSimulated && (
            <button className="btn demo" onClick={handleRunSimulation}>
              <FlaskConical size={12} /> Run Simulation
            </button>
          )}
          <button className="btn active" onClick={handleOpenSettings}>
            <Plug size={12} /> {isStandby ? "Connect Sensor" : "Data Source"}
          </button>
          <button className="btn primary" onClick={handleStart} disabled={running}>
            <Play size={12} /> Start
          </button>
          <button className="btn warn" onClick={handlePause} disabled={!running}>
            <Pause size={12} /> Pause
          </button>
          <button className="btn danger" onClick={() => setResetConfirmOpen(true)}>
            <RotateCcw size={12} /> Reset
          </button>
          <button
            className={`btn ${activeAlarms.length > 0 ? "danger" : ""}`}
            onClick={handleOpenAlarms}
          >
            <Bell size={12} /> Alarms ({activeAlarms.length})
          </button>
          <button className="btn" onClick={handleExportCsv}>
            <Download size={12} /> Export CSV ({logRows})
          </button>
          <button className="btn" onClick={handleOpenSettings}>
            <Settings size={12} /> Settings
          </button>
        </div>
      </div>

      {/* Row 2: Top Instrumentation Bar */}
      <TopBar frame={frame} wsConnected={wsConnected} />

      {/* Row 3: Left Harvesters | Centre Energy Flow & Storage | Right Kinematics */}
      <main className="main-grid">
        <aside className="col-stack">
          <GeneratorCard
            harvester={frame?.harvesters.teng ?? null}
            title="Chassis DIV-TENG"
            subtitle="Double-Impact Triboelectric Nanogenerator"
            color={GENERATOR_COLORS.teng}
            sessionPeakV={sessionPeaks.teng}
            isStandby={isStandby}
          />
          <GeneratorCard
            harvester={frame?.harvesters.suspension ?? null}
            title="Suspension Linear EM"
            subtitle="Direct Linear Electromagnetic Generator"
            color={GENERATOR_COLORS.suspension}
            sessionPeakV={sessionPeaks.suspension}
            isStandby={isStandby}
          />
          <GeneratorCard
            harvester={frame?.harvesters.engine ?? null}
            title="Engine Spring-Mass EM"
            subtitle="Spring-Mass Vibration Harvester"
            color={GENERATOR_COLORS.engine}
            sessionPeakV={sessionPeaks.engine}
            isStandby={isStandby}
          />
        </aside>

        <StorageCenter frame={frame} />

        <KinematicsPanel frame={frame} />
      </main>

      {/* Alarm Drawer */}
      <AlarmDrawer
        open={alarmOpen}
        onClose={() => setAlarmOpen(false)}
        active={activeAlarms}
        events={alarmEvents}
      />

      {/* Settings Modal */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        backendMode={backendMode}
        appState={appState}
        serialPorts={serialPorts}
        onRefreshPorts={fetchSerialPorts}
        onSaveSettings={handleSaveSettings}
        onSwitchSource={handleSwitchSource}
        onUploadCsv={handleUploadCsv}
      />

      {/* Reset Confirmation Modal */}
      {resetConfirmOpen && (
        <div className="overlay" onClick={() => setResetConfirmOpen(false)}>
          <div className="modal small" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>Confirm Session Reset</strong>
            </div>
            <div className="modal-body">
              <p style={{ lineHeight: 1.5, color: "#334155" }}>
                This will clear accumulated energy totals, trip distance, session peak voltages,
                waveform buffers, alarm event logs, and the logged CSV buffer.
              </p>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setResetConfirmOpen(false)}>
                Cancel
              </button>
              <button className="btn danger" onClick={handleResetConfirm}>
                <RotateCcw size={12} /> Confirm Reset
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
