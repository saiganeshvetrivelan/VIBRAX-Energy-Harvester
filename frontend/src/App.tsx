import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bell,
  Download,
  FlaskConical,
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
  TelemetryWsMessage,
} from "./types/telemetry";
import { GENERATOR_COLORS } from "./utils/format";
import { TopBar } from "./components/TopBar";
import { GeneratorCard } from "./components/GeneratorCard";
import { StorageCenter } from "./components/StorageCenter";
import { KinematicsPanel } from "./components/KinematicsPanel";
import { AlarmDrawer } from "./components/AlarmDrawer";
import { SettingsModal } from "./components/SettingsModal";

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

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch("/api/state");
      if (res.ok) {
        const data = (await res.json()) as AppStateResponse;
        setAppState(data);
        setRunning(data.running);
        setLogRows(data.log_rows);
      }
    } catch {
      // Backend may still be starting
    }
  }, []);

  const fetchAlarms = useCallback(async () => {
    try {
      const res = await fetch("/api/alarms");
      if (res.ok) {
        const data = await res.json();
        setAlarmEvents(data.events ?? []);
      }
    } catch {
      // ignore
    }
  }, []);

  const fetchSerialPorts = useCallback(async () => {
    try {
      const res = await fetch("/api/serial/ports");
      if (res.ok) {
        const data = await res.json();
        setSerialPorts(data.ports ?? []);
      }
    } catch {
      setSerialPorts([]);
    }
  }, []);

  useEffect(() => {
    fetchState();
    fetchAlarms();
    fetchSerialPorts();
  }, [fetchState, fetchAlarms, fetchSerialPorts]);

  // WebSocket live telemetry loop with auto-reconnect
  useEffect(() => {
    let closed = false;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === "https:" ? "wss" : "ws";
      const wsUrl = `${proto}://${window.location.host}/ws/telemetry`;
      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        setWsConnected(true);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as TelemetryWsMessage;
          if (msg.type !== "telemetry") return;
          const f = msg.frame;
          setFrame(f);
          setRunning(f.running);
          setSessionPeaks(msg.session_peaks_v);
          setLogRows(msg.log_rows);
        } catch {
          // ignore malformed frame
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!closed) {
          retryTimer = window.setTimeout(connect, 1500);
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();
    return () => {
      closed = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      ws?.close();
    };
  }, []);

  const handleStart = async () => {
    await fetch("/api/control/start", { method: "POST" });
    setRunning(true);
    fetchState();
  };

  const handlePause = async () => {
    await fetch("/api/control/pause", { method: "POST" });
    setRunning(false);
    fetchState();
  };

  const handleResetConfirm = async () => {
    await fetch("/api/control/reset", { method: "POST" });
    setSessionPeaks({ teng: 0, suspension: 0, engine: 0 });
    setAlarmEvents([]);
    setLogRows(0);
    setResetConfirmOpen(false);
    fetchState();
  };

  const handleSaveSettings = async (payload: Record<string, unknown>) => {
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(await res.text());
    await fetchState();
  };

  const handleSwitchSource = async (
    sourceType: DataSourceType,
    options: { serial_port?: string; baudrate?: number; csv_path?: string }
  ) => {
    const res = await fetch("/api/source/select", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source_type: sourceType, ...options }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: "Failed to switch source" }));
      throw new Error(err.detail || "Failed to switch source");
    }
    await fetchState();
  };

  const handleUploadCsv = async (file: File) => {
    const content = await file.text();
    const res = await fetch("/api/source/csv/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: file.name, content }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: "CSV upload failed" }));
      throw new Error(err.detail || "CSV upload failed");
    }
    await fetchState();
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
          <a className="btn" href="/api/export/csv" download="harvester_telemetry.csv">
            <Download size={12} /> Export CSV ({logRows})
          </a>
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
