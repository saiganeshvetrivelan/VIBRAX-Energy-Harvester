import React from "react";
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  PauseCircle,
  Wifi,
  WifiOff,
  HelpCircle,
} from "lucide-react";

type Variant = "ok" | "warning" | "alarm" | "muted" | "info";

interface StatusPillProps {
  variant: Variant;
  label: string;
  icon?: "ok" | "warn" | "alarm" | "pause" | "online" | "offline" | "active" | "unknown";
}

export const StatusPill: React.FC<StatusPillProps> = ({ variant, label, icon }) => {
  const size = 12;
  const IconEl = () => {
    switch (icon) {
      case "ok":
        return <CheckCircle2 size={size} />;
      case "warn":
        return <AlertTriangle size={size} />;
      case "alarm":
        return <AlertOctagon size={size} />;
      case "pause":
        return <PauseCircle size={size} />;
      case "online":
        return <Wifi size={size} />;
      case "offline":
        return <WifiOff size={size} />;
      case "active":
        return <Activity size={size} />;
      case "unknown":
        return <HelpCircle size={size} />;
      default:
        return null;
    }
  };

  return (
    <span className={`status-pill ${variant}`}>
      {icon && <IconEl />}
      <span>{label}</span>
    </span>
  );
};
