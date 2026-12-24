import React from "react";
import { TelemetryFrame } from "../types/telemetry";
import { fmtNum, GENERATOR_COLORS } from "../utils/format";

interface EnergyFlowDiagramProps {
  frame: TelemetryFrame | null;
}

export const EnergyFlowDiagram: React.FC<EnergyFlowDiagramProps> = ({ frame }) => {
  const tengActive = !!frame?.harvesters.teng.conditioned.active;
  const suspActive = !!frame?.harvesters.suspension.conditioned.active;
  const engActive = !!frame?.harvesters.engine.conditioned.active;
  const anyActive = tengActive || suspActive || engActive;
  const batCurrent = frame?.storage.battery.current_a ?? 0;
  const transferActive = batCurrent > 0.001;

  const pTeng = frame?.harvesters.teng.conditioned.power_w ?? 0;
  const pSusp = frame?.harvesters.suspension.conditioned.power_w ?? 0;
  const pEng = frame?.harvesters.engine.conditioned.power_w ?? 0;
  const pTot = frame?.totals.conditioned_power_w ?? 0;
  const vSc = frame?.storage.supercapacitor.voltage_v ?? 0;
  const vBat = frame?.storage.battery.voltage_v ?? 0;
  const socLabel =
    frame?.storage.battery.soc_pct !== null && frame?.storage.battery.soc_pct !== undefined
      ? frame.data_origin === "standby_zero"
        ? "0.0% (standby)"
        : `${frame.storage.battery.soc_pct.toFixed(1)}%`
      : "N/A (no BMS)";

  return (
    <div className="flow-box">
      <svg viewBox="0 0 680 220" className="flow-svg" role="img" aria-label="Energy harvesting flow diagram">
        <defs>
          <marker id="arrCyan" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
            <polygon points="0 0, 7 3.5, 0 7" fill={GENERATOR_COLORS.teng} />
          </marker>
          <marker id="arrAmber" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
            <polygon points="0 0, 7 3.5, 0 7" fill={GENERATOR_COLORS.suspension} />
          </marker>
          <marker id="arrViolet" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
            <polygon points="0 0, 7 3.5, 0 7" fill={GENERATOR_COLORS.engine} />
          </marker>
          <marker id="arrGreen" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
            <polygon points="0 0, 7 3.5, 0 7" fill={GENERATOR_COLORS.conditioned} />
          </marker>
          <marker id="arrGold" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
            <polygon points="0 0, 7 3.5, 0 7" fill={GENERATOR_COLORS.battery} />
          </marker>
        </defs>

        {/* Stage Labels */}
        <text x="68" y="16" textAnchor="middle" fill="#64748b" fontSize="9.5" fontWeight="700">1. HARVESTERS (RAW)</text>
        <text x="235" y="16" textAnchor="middle" fill="#64748b" fontSize="9.5" fontWeight="700">2. PROT / RECT / PMIC (HW)</text>
        <text x="415" y="16" textAnchor="middle" fill="#64748b" fontSize="9.5" fontWeight="700">3. SUPERCAP STAGE</text>
        <text x="595" y="16" textAnchor="middle" fill="#64748b" fontSize="9.5" fontWeight="700">4. BATTERY STAGE</text>

        {/* Connectors: Harvesters -> Conditioning */}
        <line
          x1="128" y1="52" x2="170" y2="52"
          stroke={GENERATOR_COLORS.teng}
          strokeWidth={tengActive ? 2.6 : 1.3}
          strokeOpacity={tengActive ? 1 : 0.35}
          className={tengActive ? "flow-line-active" : ""}
          markerEnd="url(#arrCyan)"
        />
        <line
          x1="128" y1="115" x2="170" y2="115"
          stroke={GENERATOR_COLORS.suspension}
          strokeWidth={suspActive ? 2.6 : 1.3}
          strokeOpacity={suspActive ? 1 : 0.35}
          className={suspActive ? "flow-line-active" : ""}
          markerEnd="url(#arrAmber)"
        />
        <line
          x1="128" y1="178" x2="170" y2="178"
          stroke={GENERATOR_COLORS.engine}
          strokeWidth={engActive ? 2.6 : 1.3}
          strokeOpacity={engActive ? 1 : 0.35}
          className={engActive ? "flow-line-active" : ""}
          markerEnd="url(#arrViolet)"
        />

        {/* Connectors: Conditioning -> Managed Bus -> Supercap */}
        <path
          d="M 298 52 L 326 52 L 326 115 L 352 115"
          fill="none"
          stroke={GENERATOR_COLORS.teng}
          strokeWidth={tengActive ? 2.2 : 1.2}
          strokeOpacity={tengActive ? 0.9 : 0.3}
          className={tengActive ? "flow-line-active" : ""}
        />
        <line
          x1="298" y1="115" x2="352" y2="115"
          stroke={anyActive ? GENERATOR_COLORS.conditioned : "#cbd5e1"}
          strokeWidth={anyActive ? 2.8 : 1.4}
          className={anyActive ? "flow-line-active" : ""}
          markerEnd="url(#arrGreen)"
        />
        <path
          d="M 298 178 L 326 178 L 326 115 L 352 115"
          fill="none"
          stroke={GENERATOR_COLORS.engine}
          strokeWidth={engActive ? 2.2 : 1.2}
          strokeOpacity={engActive ? 0.9 : 0.3}
          className={engActive ? "flow-line-active" : ""}
        />

        {/* Supercap -> Managed DC-DC -> Battery (NOT directly paralleled) */}
        <line
          x1="476" y1="115" x2="532" y2="115"
          stroke={transferActive ? GENERATOR_COLORS.battery : "#cbd5e1"}
          strokeWidth={transferActive ? 2.5 : 1.3}
          className={transferActive ? "flow-line-active" : ""}
          markerEnd="url(#arrGold)"
        />
        <rect x="485" y="96" width="40" height="14" rx="3" fill="#ffffff" stroke="#94a3b8" strokeWidth="1" />
        <text x="505" y="106" textAnchor="middle" fill="#334155" fontSize="7.5" fontWeight="700">DC-DC</text>
        <text x="505" y="132" textAnchor="middle" fill="#64748b" fontSize="7">ISOLATED</text>

        {/* Harvester Nodes */}
        <g>
          <rect x="8" y="30" width="120" height="44" rx="6" fill="#ffffff" stroke={GENERATOR_COLORS.teng} strokeWidth="1.6" />
          <text x="68" y="49" textAnchor="middle" fill={GENERATOR_COLORS.teng} fontSize="11" fontWeight="700">CHASSIS DIV-TENG</text>
          <text x="68" y="64" textAnchor="middle" fill="#475569" fontSize="9.5">Bipolar Pulses</text>
        </g>

        <g>
          <rect x="8" y="93" width="120" height="44" rx="6" fill="#ffffff" stroke={GENERATOR_COLORS.suspension} strokeWidth="1.6" />
          <text x="68" y="112" textAnchor="middle" fill={GENERATOR_COLORS.suspension} fontSize="11" fontWeight="700">SUSPENSION EM</text>
          <text x="68" y="127" textAnchor="middle" fill="#475569" fontSize="9.5">Linear Generator</text>
        </g>

        <g>
          <rect x="8" y="156" width="120" height="44" rx="6" fill="#ffffff" stroke={GENERATOR_COLORS.engine} strokeWidth="1.6" />
          <text x="68" y="175" textAnchor="middle" fill={GENERATOR_COLORS.engine} fontSize="11" fontWeight="700">ENGINE EM</text>
          <text x="68" y="190" textAnchor="middle" fill="#475569" fontSize="9.5">Spring-Mass</text>
        </g>

        {/* Conditioning Nodes */}
        <g>
          <rect x="172" y="30" width="126" height="44" rx="6" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.2" />
          <text x="235" y="48" textAnchor="middle" fill="#0f172a" fontSize="11" fontWeight="700">COND CH-1</text>
          <text x="235" y="64" textAnchor="middle" fill="#047857" fontSize="10" fontWeight="700" fontFamily="Cascadia Mono, Consolas, monospace">
            {fmtNum(pTeng, 3)} W
          </text>
        </g>

        <g>
          <rect x="172" y="93" width="126" height="44" rx="6" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.2" />
          <text x="235" y="111" textAnchor="middle" fill="#0f172a" fontSize="11" fontWeight="700">COND CH-2</text>
          <text x="235" y="127" textAnchor="middle" fill="#047857" fontSize="10" fontWeight="700" fontFamily="Cascadia Mono, Consolas, monospace">
            {fmtNum(pSusp, 3)} W
          </text>
        </g>

        <g>
          <rect x="172" y="156" width="126" height="44" rx="6" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.2" />
          <text x="235" y="174" textAnchor="middle" fill="#0f172a" fontSize="11" fontWeight="700">COND CH-3</text>
          <text x="235" y="190" textAnchor="middle" fill="#047857" fontSize="10" fontWeight="700" fontFamily="Cascadia Mono, Consolas, monospace">
            {fmtNum(pEng, 3)} W
          </text>
        </g>

        {/* Total Bus Pill */}
        <rect x="305" y="195" width="120" height="19" rx="4" fill="rgba(5,150,105,0.07)" stroke="rgba(5,150,105,0.4)" strokeWidth="1" />
        <text x="365" y="208" textAnchor="middle" fill="#047857" fontSize="9.5" fontWeight="700" fontFamily="Cascadia Mono, Consolas, monospace">
          Σ COND: {fmtNum(pTot, 2)} W
        </text>

        {/* Supercapacitor Node */}
        <g>
          <rect x="355" y="75" width="120" height="80" rx="8" fill="#ecfdf5" stroke={GENERATOR_COLORS.conditioned} strokeWidth="1.8" />
          <text x="415" y="96" textAnchor="middle" fill={GENERATOR_COLORS.conditioned} fontSize="12" fontWeight="700">SUPERCAPACITOR</text>
          <text x="415" y="116" textAnchor="middle" fill="#0f172a" fontSize="11" fontWeight="800" fontFamily="Cascadia Mono, Consolas, monospace">
            {fmtNum(vSc, 2)} V
          </text>
          <text x="415" y="135" textAnchor="middle" fill="#475569" fontSize="9">
            C = {frame?.storage.supercapacitor.capacitance_f ?? "—"} F
          </text>
        </g>

        {/* Battery Node */}
        <g>
          <rect x="535" y="75" width="132" height="80" rx="8" fill="#fffbeb" stroke={GENERATOR_COLORS.battery} strokeWidth="1.8" />
          <text x="601" y="96" textAnchor="middle" fill={GENERATOR_COLORS.battery} fontSize="12" fontWeight="700">BATTERY STORAGE</text>
          <text x="601" y="116" textAnchor="middle" fill="#0f172a" fontSize="11" fontWeight="800" fontFamily="Cascadia Mono, Consolas, monospace">
            {fmtNum(vBat, 2)} V
          </text>
          <text x="601" y="135" textAnchor="middle" fill="#475569" fontSize="9">
            SOC: {socLabel}
          </text>
        </g>
      </svg>
    </div>
  );
};
