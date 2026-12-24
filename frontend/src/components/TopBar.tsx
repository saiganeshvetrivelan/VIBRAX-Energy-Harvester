import React, { useEffect, useState } from "react";
import { TelemetryFrame } from "../types/telemetry";
import { fmtDistance } from "../utils/format";
import { RadialGauge } from "./RadialGauge";
import { StatusPill } from "./StatusPill";

interface TopBarProps {
  frame: TelemetryFrame | null;
  wsConnected: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({ frame, wsConnected }) => {
  const [clockText, setClockText] = useState<string>("--:--:--");

  useEffect(() => {
    const tick = () => {
      setClockText(
        new Date().toLocaleTimeString([], {
          hour12: false,
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })
      );
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  const speed = frame?.vehicle.speed_kmh ?? 0;
  const rpm = frame?.vehicle.rpm ?? 0;
  const dist = fmtDistance(frame?.vehicle.distance_m ?? 0);

  const isStandby = !frame || frame.data_origin === "standby_zero";
  const engineState = frame?.vehicle.engine_state ?? "off";
  const enginePill =
    engineState === "running"
      ? { variant: "ok" as const, icon: "active" as const, label: "RUNNING" }
      : engineState === "idle"
      ? { variant: "info" as const, icon: "ok" as const, label: "IDLE" }
      : engineState === "off"
      ? { variant: "muted" as const, icon: "pause" as const, label: "OFF" }
      : { variant: "muted" as const, icon: "unknown" as const, label: "N/A" };

  const sysStatus = !wsConnected ? "disconnected" : frame?.system_status ?? "disconnected";
  const sysPill =
    isStandby
      ? { variant: "muted" as const, icon: "offline" as const, label: "STANDBY" }
      : sysStatus === "ok"
      ? { variant: "ok" as const, icon: "ok" as const, label: "OK" }
      : sysStatus === "warning"
      ? { variant: "warning" as const, icon: "warn" as const, label: "WARNING" }
      : sysStatus === "alarm"
      ? { variant: "alarm" as const, icon: "alarm" as const, label: "ALARM" }
      : sysStatus === "paused"
      ? { variant: "muted" as const, icon: "pause" as const, label: "PAUSED" }
      : sysStatus === "disconnected"
      ? { variant: "alarm" as const, icon: "offline" as const, label: "OFFLINE" }
      : { variant: "muted" as const, icon: "unknown" as const, label: "NO DATA" };

  const sourceLabel =
    frame?.data_source === "csv_replay" ? "CSV REPLAY" : "SERIAL DAQ";

  const isSimulation = frame?.data_source === "simulation";
  const hardwareConnected = wsConnected && !!frame?.connected && !isStandby && !isSimulation;

  return (
    <header className="topbar">
      <RadialGauge
        title="SPEED"
        unit="km/h"
        value={speed}
        max={120}
        accentColor="#0369a1"
        warnStartRatio={0.83}
        digits={1}
      />
      <RadialGauge
        title="ENGINE"
        unit="RPM"
        value={rpm}
        max={3000}
        accentColor="#6d28d9"
        warnStartRatio={0.8}
        digits={0}
      />

      <div className="topbar-metrics">
        <div className="kpi-tile">
          <span className="kpi-label">Trip Distance</span>
          <span className="kpi-value tabular">
            {dist.value}
            {dist.unit && <span className="kpi-unit">{dist.unit}</span>}
          </span>
        </div>

        <div className="kpi-tile">
          <span className="kpi-label">Engine State</span>
          <StatusPill {...enginePill} />
        </div>

        <div className="kpi-tile">
          <span className="kpi-label">System Status</span>
          <StatusPill {...sysPill} />
        </div>

        <div className="kpi-tile">
          <span className="kpi-label">Data Source</span>
          <StatusPill
            variant={isSimulation ? "info" : hardwareConnected ? "ok" : "info"}
            icon={isSimulation ? "active" : hardwareConnected ? "active" : "offline"}
            label={isSimulation ? "SIMULATION" : sourceLabel}
          />
        </div>

        <div className="kpi-tile">
          <span className="kpi-label">Sensor Link</span>
          <StatusPill
            variant={isSimulation ? "info" : hardwareConnected ? "ok" : "muted"}
            icon={isSimulation ? "active" : hardwareConnected ? "online" : "offline"}
            label={isSimulation ? "SIMULATED" : hardwareConnected ? "CONNECTED" : "AWAITING"}
          />
        </div>

        <div className="kpi-tile">
          <span className="kpi-label">System Clock</span>
          <span className="kpi-value tabular">{clockText}</span>
        </div>
      </div>
    </header>
  );
};
