# Smart Vehicle Mechanical Energy Harvesting System — Hardware Monitoring Dashboard

Local, offline-capable automotive HMI monitoring dashboard for **real sensor data** from a heavy-truck multi-source vibration energy harvesting system:

1. **Chassis:** Double-impact triboelectric nanogenerator (**DIV-TENG**)
2. **Suspension:** Direct linear electromagnetic generator
3. **Engine:** Spring-mass electromagnetic vibration harvester

Each harvester feeds its own hardware protection, rectification, and power management stage before a **managed supercapacitor + battery** storage stage (not directly paralleled).

> **Honesty & Safety Notices**
> - **Prototype simulation mode:** The dashboard starts in a built-in, clearly-labelled simulation (`data_source: "simulation"`, `data_origin: "simulated"`) for prototype demos without hardware. Every simulated frame is tagged **`SIMULATION — PROTOTYPE DEMO DATA (NOT MEASURED)`**. It runs in slow motion by default (`simulation_time_scale: 0.1` in `backend/config/app_defaults.json`) so changing values are easy to follow. Switch to real **Serial Hardware** or **CSV Replay** in Settings at any time.
> - **No fabricated hardware readings:** In Serial mode, while no sensor is connected, the dashboard displays explicit `0` baseline values tagged `AWAITING HARDWARE SENSOR — STANDBY ZERO VALUES (NOT MEASURED)`. Standby rows are not written to exported CSV logs.
> - **Missing live fields:** Once hardware is connected, any unmeasured field (including battery SOC without a BMS) is transmitted as `null` and rendered as **`N/A`**.
> - **Monitor only:** All electrical protection is performed in hardware.
> - **Thresholds not validated:** Editable alarm thresholds in [`backend/config/app_defaults.json`](backend/config/app_defaults.json) and Settings are placeholder values explicitly marked **NOT VALIDATED**.

---

## Quick Prototype Demo (No Hardware Required)

1. Start the backend and frontend (commands below).
2. Open the dashboard at `http://127.0.0.1:5173` — it automatically runs the **built-in prototype simulation** with clearly-labelled synthetic data.
3. Click **Run Simulation** in the toolbar (or choose **Built-in Simulation** in **Settings → Data Source**) whenever you want to switch back to demo mode.
4. To use real hardware instead, choose **Serial Hardware** in Settings and connect your DAQ.

---

## Hosted Demo (GitHub Pages)

The dashboard is published at <https://saiganeshvetrivelan.github.io/VIBRAX-Energy-Harvester/> by the workflow in [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml).

GitHub Pages only serves static files, so the hosted build cannot run the FastAPI backend or connect to serial hardware. When no backend is reachable, the frontend automatically falls back to an **in-browser port of the same clearly-labelled prototype simulation** (`data_source: "simulation"`, `data_origin: "simulated"`): live charts, gauges, controls, settings, alarms, and CSV export all work in the browser, while Serial Hardware and CSV Replay are disabled. When you run the dashboard locally with the backend (`npm run dev` + uvicorn), it automatically uses the real backend instead.

---

## Connecting Real Sensors (Serial / ESP32 / Arduino)

1. Flash [`firmware/esp32_harvester_node/esp32_harvester_node.ino`](firmware/esp32_harvester_node/esp32_harvester_node.ino) (or any DAQ emitting newline-delimited JSON per [`docs/DATA_SCHEMA.md`](docs/DATA_SCHEMA.md)).
2. Open the dashboard at `http://127.0.0.1:5173`.
3. Click **Data Source** (or **Settings**), choose **Serial Hardware**, pick your COM port (e.g. `COM3`), set baudrate (`115200`), and click **Connect Serial Port**.
4. As soon as valid NDJSON frames arrive, the banner turns green: **`LIVE MEASURED DATA — SERIAL HARDWARE`**.

---

## Running Locally (Windows PowerShell)

### Backend (FastAPI + WebSocket + pyserial)
```powershell
cd "d:\project vib"
python -m venv .venv
.\.venv\Scripts\pip install -r backend\requirements.txt
$env:PYTHONPATH = "d:\project vib\backend"
.\.venv\Scripts\uvicorn app.main:app --host 127.0.0.1 --port 8000
```

### Frontend (React + TypeScript + Vite + Apache ECharts)
```powershell
cd "d:\project vib\frontend"
npm install
npm run dev
```

### Unit Tests & Production Build
```powershell
cd "d:\project vib"
$env:PYTHONPATH = "d:\project vib\backend"
.\.venv\Scripts\pytest -v backend\tests

cd "d:\project vib\frontend"
npm run build
```

To build the static GitHub Pages bundle locally, set `VITE_BASE_PATH=/VIBRAX-Energy-Harvester/` before `npm run build`. Set `VITE_BACKEND_MODE=embedded` to force the in-browser demo or `VITE_BACKEND_MODE=server` to require the backend.
