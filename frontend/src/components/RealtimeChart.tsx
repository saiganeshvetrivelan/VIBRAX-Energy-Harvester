import React, { useEffect, useRef } from "react";
import * as echarts from "echarts";

interface RealtimeChartProps {
  title: string;
  badgeText: string;
  badgeClass: "raw" | "cond";
  unit: string;
  color: string;
  sampleRateLabel?: string;
  data: number[];
  symmetricZero?: boolean;
  areaFill?: boolean;
}

export const RealtimeChart: React.FC<RealtimeChartProps> = ({
  title,
  badgeText,
  badgeClass,
  unit,
  color,
  sampleRateLabel,
  data,
  symmetricZero = true,
  areaFill = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const chart = echarts.init(containerRef.current, undefined, { renderer: "canvas" });
    chartRef.current = chart;

    chart.setOption({
      animation: false,
      backgroundColor: "transparent",
      grid: { top: 8, right: 8, bottom: 18, left: 42 },
      xAxis: {
        type: "category",
        show: true,
        boundaryGap: false,
        axisLine: { lineStyle: { color: "#263445" } },
        axisTick: { show: false },
        axisLabel: { show: false },
        data: [],
      },
      yAxis: {
        type: "value",
        scale: !symmetricZero,
        splitNumber: 3,
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { lineStyle: { color: "#1c2635", type: "dashed" } },
        axisLabel: {
          color: "#8fa1b5",
          fontSize: 9.5,
          fontFamily: "Cascadia Mono, Consolas, monospace",
        },
      },
      tooltip: {
        trigger: "axis",
        backgroundColor: "#0e141d",
        borderColor: "#2e3f54",
        textStyle: { color: "#f1f5f9", fontSize: 11, fontFamily: "Cascadia Mono, Consolas, monospace" },
        formatter: (params: unknown) => {
          const arr = params as Array<{ value: number }>;
          if (!arr || !arr.length) return "";
          const v = arr[0].value;
          return Number.isFinite(v) ? `${v.toFixed(3)} ${unit}` : "N/A";
        },
      },
      series: [
        {
          type: "line",
          showSymbol: false,
          sampling: "minmax",
          lineStyle: { color, width: 1.5 },
          areaStyle: areaFill ? { color, opacity: 0.14 } : undefined,
          data: [],
        },
      ],
    });

    const onResize = () => chart.resize();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      chart.dispose();
    };
  }, [color, unit, symmetricZero, areaFill]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    let minVal: number | undefined;
    let maxVal: number | undefined;
    if (symmetricZero && data.length > 0) {
      let m = 0.5;
      for (let i = 0; i < data.length; i++) {
        const a = Math.abs(data[i]);
        if (a > m) m = a;
      }
      const padded = Number((m * 1.15).toPrecision(2));
      minVal = -padded;
      maxVal = padded;
    } else if (!symmetricZero) {
      minVal = 0;
    }

    chart.setOption({
      yAxis: { min: minVal, max: maxVal },
      xAxis: { data: data.map((_, i) => i) },
      series: [{ data }],
    });
  }, [data, symmetricZero]);

  return (
    <div className="chart-card">
      <div className="chart-head">
        <span style={{ color, display: "flex", alignItems: "center", gap: 6 }}>
          {title}
          <span className={`tag-badge ${badgeClass}`}>{badgeText}</span>
        </span>
        <span style={{ color: "#8fa1b5", fontSize: 9.5, fontFamily: "var(--font-mono)" }}>
          {sampleRateLabel ? `${sampleRateLabel} · ` : ""}
          {unit}
        </span>
      </div>
      <div ref={containerRef} className="chart-canvas" />
    </div>
  );
};
