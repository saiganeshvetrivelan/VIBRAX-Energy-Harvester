"""FastAPI backend server for real-sensor mechanical energy harvesting monitoring."""

from __future__ import annotations

import json
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Optional

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, PlainTextResponse
from pydantic import BaseModel

from app.config_loader import PROJECT_ROOT
from app.engine import TelemetryEngine
from app.schema import export_json_schema
from app.sources.csv_source import CsvReplaySource
from app.sources.serial_source import SerialSource, list_serial_ports
from app.sources.simulation_source import SimulationSource

engine = TelemetryEngine()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await engine.start_loop()
    try:
        yield
    finally:
        await engine.stop_loop()


app = FastAPI(
    title="Smart Vehicle Mechanical Energy Harvesting Monitor (Hardware + Prototype Simulation)",
    version="1.2.0",
    description="Local, offline-capable telemetry backend for real sensor data over serial NDJSON, CSV replay, or clearly-labelled prototype simulation.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class SettingsRequest(BaseModel):
    supercap_capacitance_f: Optional[float] = None
    sample_rates_hz: Optional[dict[str, float]] = None
    thresholds: Optional[dict[str, Any]] = None
    serial_port: Optional[str] = None
    serial_baudrate: Optional[int] = None
    logging_enabled: Optional[bool] = None


class SourceSelectRequest(BaseModel):
    source_type: str
    serial_port: Optional[str] = None
    baudrate: Optional[int] = None
    csv_path: Optional[str] = None
    scenario: Optional[str] = None


class CsvUploadRequest(BaseModel):
    filename: str
    content: str


@app.get("/", response_class=HTMLResponse)
async def root_status_page() -> str:
    """Minimal diagnostic page to verify live serial/CSV/simulation/standby streaming."""
    return """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Harvester Hardware Telemetry Backend</title>
<style>
  body { background:#0b0f14; color:#e6edf3; font-family:ui-monospace,Consolas,monospace; margin:24px; }
  .banner { background:#1e293b; color:#cbd5e1; border:1px solid #475569; padding:8px 14px; font-weight:700; display:inline-block; border-radius:4px; margin-bottom:14px; }
  .banner.live { background:#064e3b; color:#a7f3d0; border-color:#10b981; }
  .banner.sim { background:#3b0764; color:#e9d5ff; border-color:#a855f7; }
  pre { background:#111720; border:1px solid #263140; padding:14px; border-radius:6px; overflow:auto; max-height:65vh; }
</style>
</head>
<body>
  <div class="banner" id="banner">CONNECTING...</div>
  <h2>Smart Vehicle Energy Harvesting — Hardware Telemetry Backend</h2>
  <pre id="raw">Waiting for WebSocket telemetry...</pre>
<script>
const ws = new WebSocket(`ws://${location.host}/ws/telemetry`);
ws.onmessage = (e) => {
  const msg = JSON.parse(e.data);
  if (msg.type !== 'telemetry') return;
  const f = msg.frame;
  const b = document.getElementById('banner');
  if (f.data_origin === 'measured') {
    b.className = 'banner live';
    b.textContent = 'LIVE MEASURED DATA — SERIAL HARDWARE';
  } else if (f.data_origin === 'simulated') {
    b.className = 'banner sim';
    b.textContent = 'SIMULATION — PROTOTYPE DEMO DATA (NOT MEASURED)';
  } else if (f.data_origin === 'replayed_measured') {
    b.className = 'banner';
    b.textContent = 'CSV REPLAY — MEASURED DATA';
  } else {
    b.className = 'banner';
    b.textContent = 'AWAITING HARDWARE SENSOR — STANDBY ZERO VALUES';
  }
  document.getElementById('raw').textContent = JSON.stringify(f, null, 2);
};
</script>
</body>
</html>"""


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {"ok": True, "source": engine.source.source_type, "running": engine.running}


@app.get("/api/schema")
async def get_schema() -> dict[str, Any]:
    return export_json_schema()


@app.get("/api/state")
async def get_state() -> dict[str, Any]:
    return engine.get_state()


@app.get("/api/alarms")
async def get_alarms() -> dict[str, Any]:
    return {
        "thresholds_validated": False,
        "active": [a.model_dump() for a in (engine.latest_frame.active_alarms if engine.latest_frame else [])],
        "events": [e.model_dump() for e in engine.calculator.event_log],
    }


@app.post("/api/control/start")
async def control_start() -> dict[str, Any]:
    engine.start()
    return {"ok": True, "running": engine.running}


@app.post("/api/control/pause")
async def control_pause() -> dict[str, Any]:
    engine.pause()
    return {"ok": True, "running": engine.running}


@app.post("/api/control/reset")
async def control_reset() -> dict[str, Any]:
    engine.reset()
    return {"ok": True, "reset": True}


@app.post("/api/settings")
async def update_settings(req: SettingsRequest) -> dict[str, Any]:
    engine.update_settings(req.model_dump(exclude_none=True))
    return {"ok": True, "state": engine.get_state()}


@app.get("/api/serial/ports")
async def get_serial_ports() -> dict[str, Any]:
    return {"ports": list_serial_ports()}


@app.post("/api/source/select")
async def select_source(req: SourceSelectRequest) -> dict[str, Any]:
    st = req.source_type
    if st == "serial":
        port = (req.serial_port if req.serial_port is not None else engine.serial_port).strip()
        baud = int(req.baudrate or engine.serial_baudrate)
        engine.serial_port = port
        engine.serial_baudrate = baud
        src = SerialSource(
            port=port,
            baudrate=baud,
            capacitance_f=engine.capacitance_f,
            sample_rates_hz=engine.sample_rates_hz,
        )
        engine.switch_source(src)
    elif st == "csv_replay":
        default_sample = PROJECT_ROOT / "samples" / "sample_telemetry.csv"
        csv_path = Path(req.csv_path) if req.csv_path else default_sample
        if not csv_path.exists():
            raise HTTPException(status_code=404, detail=f"CSV file not found: {csv_path}")
        try:
            src = CsvReplaySource(csv_path=csv_path, capacitance_f=engine.capacitance_f, loop=True)
        except Exception as e:
            raise HTTPException(status_code=400, detail=f"Failed to load CSV: {e}") from e
        engine.switch_source(src)
    elif st == "simulation":
        src = SimulationSource(
            capacitance_f=engine.capacitance_f,
            sample_rates_hz=engine.sample_rates_hz,
            scenario=req.scenario or "prototype_demo",
            time_scale=engine.simulation_time_scale,
        )
        engine.switch_source(src)
    else:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported source_type: {st} (supported: serial, csv_replay, simulation)",
        )

    return {"ok": True, "state": engine.get_state()}


@app.post("/api/source/csv/upload")
async def upload_csv(req: CsvUploadRequest) -> dict[str, Any]:
    uploads_dir = PROJECT_ROOT / "samples" / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)
    safe_name = Path(req.filename).name or "uploaded.csv"
    dest = uploads_dir / safe_name
    dest.write_text(req.content, encoding="utf-8")
    try:
        src = CsvReplaySource(csv_path=dest, capacitance_f=engine.capacitance_f, loop=True)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid CSV replay file: {e}") from e
    engine.switch_source(src)
    return {"ok": True, "filename": safe_name, "state": engine.get_state()}


@app.get("/api/export/csv", response_class=PlainTextResponse)
async def export_csv() -> PlainTextResponse:
    csv_text = engine.logger.export_csv()
    return PlainTextResponse(
        content=csv_text,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="harvester_telemetry.csv"'},
    )


@app.websocket("/ws/telemetry")
async def ws_telemetry(websocket: WebSocket) -> None:
    await websocket.accept()
    engine.clients.add(websocket)
    try:
        if engine.latest_frame is not None:
            is_standby = engine.latest_frame.data_origin == "standby_zero"
            peaks = (
                {"teng": 0.0, "suspension": 0.0, "engine": 0.0}
                if is_standby
                else engine.calculator.session_peaks_v
            )
            await websocket.send_text(
                json.dumps(
                    {
                        "type": "telemetry",
                        "frame": engine.latest_frame.model_dump(),
                        "session_peaks_v": peaks,
                        "log_rows": engine.logger.row_count,
                        "logging_enabled": engine.logger.logging_enabled,
                    }
                )
            )
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        engine.clients.discard(websocket)
