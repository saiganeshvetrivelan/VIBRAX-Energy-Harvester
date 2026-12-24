import {
  AppStateResponse,
  DataSourceType,
  TelemetryWsMessage,
} from "../types/telemetry";
import {
  AlarmsResponse,
  EmbeddedBackend,
  SourceSelectOptions,
} from "../demo/embeddedBackend";

export type BackendMode = "server" | "embedded";

export interface BackendInfo {
  mode: BackendMode;
}

export interface TelemetryHandlers {
  onMessage: (msg: TelemetryWsMessage) => void;
  onStatus: (connected: boolean) => void;
}

export interface SerialPortsResponse {
  ports: string[];
}

export type ControlAction = "start" | "pause" | "reset";

let modePromise: Promise<BackendMode> | null = null;
let activeMode: BackendMode | null = null;
let embeddedBackend: EmbeddedBackend | null = null;

function getEmbeddedBackend(): EmbeddedBackend {
  if (!embeddedBackend) {
    embeddedBackend = new EmbeddedBackend();
  }
  return embeddedBackend;
}

async function probeServer(): Promise<boolean> {
  if (typeof window === "undefined" || typeof fetch !== "function") return false;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch("/api/health", { signal: controller.signal, cache: "no-store" });
    if (!res.ok) return false;
    const data: unknown = await res.json();
    if (typeof data !== "object" || data === null) return false;
    const record = data as { ok?: unknown; source?: unknown };
    return record.ok === true && typeof record.source === "string";
  } catch {
    return false;
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function resolveBackend(): Promise<BackendInfo> {
  if (!modePromise) {
    modePromise = (async () => {
      const forced = import.meta.env.VITE_BACKEND_MODE as string | undefined;
      let mode: BackendMode;
      if (forced === "embedded") {
        mode = "embedded";
      } else if (forced === "server") {
        mode = "server";
      } else {
        mode = (await probeServer()) ? "server" : "embedded";
      }
      activeMode = mode;
      return mode;
    })();
  }
  const mode = await modePromise;
  return { mode };
}

async function requireMode(): Promise<BackendMode> {
  if (activeMode) return activeMode;
  const info = await resolveBackend();
  return info.mode;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const data: unknown = await res.json();
      if (
        typeof data === "object" &&
        data !== null &&
        typeof (data as { detail?: unknown }).detail === "string"
      ) {
        detail = (data as { detail: string }).detail;
      }
    } catch {
      detail = `${res.status} ${res.statusText}`;
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export async function getState(): Promise<AppStateResponse> {
  if ((await requireMode()) === "embedded") {
    return getEmbeddedBackend().getState();
  }
  return requestJson<AppStateResponse>("/api/state");
}

export async function getAlarms(): Promise<AlarmsResponse> {
  if ((await requireMode()) === "embedded") {
    return getEmbeddedBackend().getAlarms();
  }
  return requestJson<AlarmsResponse>("/api/alarms");
}

export async function getSerialPorts(): Promise<SerialPortsResponse> {
  if ((await requireMode()) === "embedded") {
    return { ports: [] };
  }
  return requestJson<SerialPortsResponse>("/api/serial/ports");
}

export async function control(action: ControlAction): Promise<void> {
  if ((await requireMode()) === "embedded") {
    const backend = getEmbeddedBackend();
    if (action === "start") backend.start();
    else if (action === "pause") backend.pause();
    else backend.reset();
    return;
  }
  await fetch(`/api/control/${action}`, { method: "POST" });
}

export async function saveSettings(payload: Record<string, unknown>): Promise<void> {
  if ((await requireMode()) === "embedded") {
    getEmbeddedBackend().updateSettings(payload);
    return;
  }
  const res = await fetch("/api/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await res.text());
}

export async function selectSource(
  sourceType: DataSourceType,
  options: SourceSelectOptions
): Promise<void> {
  if ((await requireMode()) === "embedded") {
    getEmbeddedBackend().selectSource(sourceType, options);
    return;
  }
  const res = await fetch("/api/source/select", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source_type: sourceType, ...options }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({ detail: "Failed to switch source" }))) as {
      detail?: string;
    };
    throw new Error(err.detail || "Failed to switch source");
  }
}

export async function uploadCsv(file: File): Promise<void> {
  if ((await requireMode()) === "embedded") {
    throw new Error(
      "CSV replay requires the local FastAPI backend. The hosted demo runs the built-in simulation only."
    );
  }
  const content = await file.text();
  const res = await fetch("/api/source/csv/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename: file.name, content }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({ detail: "CSV upload failed" }))) as {
      detail?: string;
    };
    throw new Error(err.detail || "CSV upload failed");
  }
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadCsv(): Promise<void> {
  let text: string;
  if ((await requireMode()) === "embedded") {
    text = getEmbeddedBackend().exportCsv();
  } else {
    const res = await fetch("/api/export/csv");
    if (!res.ok) throw new Error("CSV export failed");
    text = await res.text();
  }
  triggerDownload(new Blob([text], { type: "text/csv;charset=utf-8" }), "harvester_telemetry.csv");
}

export function subscribeTelemetry(handlers: TelemetryHandlers): () => void {
  let closed = false;
  let cleanup: (() => void) | null = null;

  resolveBackend()
    .then(({ mode }) => {
      if (closed) return;
      if (mode === "embedded") {
        const backend = getEmbeddedBackend();
        const unsubscribe = backend.subscribe(handlers.onMessage);
        handlers.onStatus(true);
        cleanup = () => {
          unsubscribe();
          handlers.onStatus(false);
        };
        return;
      }

      let ws: WebSocket | null = null;
      let retryTimer: number | null = null;

      const connect = () => {
        if (closed) return;
        const proto = window.location.protocol === "https:" ? "wss" : "ws";
        const wsUrl = `${proto}://${window.location.host}/ws/telemetry`;
        ws = new WebSocket(wsUrl);

        ws.onopen = () => {
          handlers.onStatus(true);
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data as string) as TelemetryWsMessage;
            handlers.onMessage(msg);
          } catch {
            // ignore malformed frame
          }
        };

        ws.onclose = () => {
          handlers.onStatus(false);
          if (!closed) {
            retryTimer = window.setTimeout(connect, 1500);
          }
        };

        ws.onerror = () => {
          ws?.close();
        };
      };

      connect();
      cleanup = () => {
        closed = true;
        if (retryTimer !== null) window.clearTimeout(retryTimer);
        ws?.close();
      };
    })
    .catch(() => {
      handlers.onStatus(false);
    });

  return () => {
    closed = true;
    cleanup?.();
  };
}
