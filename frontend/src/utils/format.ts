export function fmtNum(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return "N/A";
  }
  return value.toFixed(digits);
}

export function fmtSignedCurrent(value: number | null | undefined, digits = 3): {
  text: string;
  flowLabel: "CHG" | "DIS" | "IDLE" | "N/A";
} {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return { text: "N/A", flowLabel: "N/A" };
  }
  const sign = value > 0.0004 ? "+" : "";
  const flowLabel = value > 0.0004 ? "CHG" : value < -0.0004 ? "DIS" : "IDLE";
  return { text: `${sign}${value.toFixed(digits)}`, flowLabel };
}

export function fmtDistance(meters: number | null | undefined): {
  value: string;
  unit: string;
} {
  if (meters === null || meters === undefined || Number.isNaN(meters)) {
    return { value: "N/A", unit: "" };
  }
  if (meters >= 1000) {
    return { value: (meters / 1000).toFixed(2), unit: "km" };
  }
  return { value: meters.toFixed(0), unit: "m" };
}

export function fmtTime(tsMs: number): string {
  const d = new Date(tsMs);
  return d.toLocaleTimeString([], {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export const GENERATOR_COLORS = {
  teng: "#0369a1",
  suspension: "#c2410c",
  engine: "#6d28d9",
  conditioned: "#047857",
  battery: "#a16207",
} as const;
