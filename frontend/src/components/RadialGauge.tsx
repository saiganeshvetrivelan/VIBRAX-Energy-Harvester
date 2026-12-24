import React, { useEffect, useRef } from "react";
import * as echarts from "echarts";

interface RadialGaugeProps {
  title: string;
  unit: string;
  value: number | null;
  max: number;
  accentColor: string;
  warnStartRatio?: number;
  digits?: number;
}

export const RadialGauge: React.FC<RadialGaugeProps> = ({
  title,
  unit,
  value,
  max,
  accentColor,
  warnStartRatio = 0.82,
  digits = 0,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const chart = echarts.init(containerRef.current, undefined, { renderer: "canvas" });
    chartRef.current = chart;

    chart.setOption({
      backgroundColor: "transparent",
      series: [
        {
          type: "gauge",
          startAngle: 205,
          endAngle: -25,
          min: 0,
          max,
          splitNumber: 4,
          radius: "96%",
          center: ["50%", "62%"],
          animation: false,
          axisLine: {
            lineStyle: {
              width: 8,
              color: [
                [warnStartRatio, "#e2e8f0"],
                [1, "rgba(220,38,38,0.35)"],
              ],
            },
          },
          progress: {
            show: true,
            width: 8,
            itemStyle: { color: accentColor },
          },
          pointer: {
            show: true,
            length: "58%",
            width: 3,
            itemStyle: { color: "#334155" },
          },
          anchor: {
            show: true,
            size: 6,
            itemStyle: { color: "#334155", borderColor: "#ffffff", borderWidth: 1.5 },
          },
          axisTick: { distance: -8, splitNumber: 2, lineStyle: { width: 1, color: "#94a3b8" } },
          splitLine: { distance: -10, length: 7, lineStyle: { width: 1.5, color: "#64748b" } },
          axisLabel: {
            distance: 10,
            color: "#64748b",
            fontSize: 8.5,
            fontFamily: "Cascadia Mono, Consolas, monospace",
            formatter: (v: number) => (v === 0 || v === max || v === max / 2 ? `${v}` : ""),
          },
          title: {
            offsetCenter: [0, "52%"],
            fontSize: 12,
            fontWeight: 700,
            color: "#475569",
          },
          detail: {
            valueAnimation: false,
            offsetCenter: [0, "24%"],
            fontSize: 11,
            fontWeight: 700,
            fontFamily: "Cascadia Mono, Consolas, monospace",
            color: "#0f172a",
            formatter: (v: number) => (Number.isNaN(v) ? "N/A" : `${v.toFixed(digits)} ${unit}`),
          },
          data: [{ value: value ?? NaN, name: title }],
        },
      ],
    });

    const onResize = () => chart.resize();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      chart.dispose();
    };
  }, [max, accentColor, warnStartRatio, title, unit, digits]);

  useEffect(() => {
    chartRef.current?.setOption({
      series: [
        {
          data: [{ value: value === null ? NaN : value, name: title }],
          detail: {
            formatter: () => (value === null ? "N/A" : `${value.toFixed(digits)}`),
          },
        },
      ],
    });
  }, [value, title, digits]);

  return (
    <div className="gauge-slot">
      <div ref={containerRef} style={{ width: "100%", height: "100%" }} />
      <div
        style={{
          position: "absolute",
          bottom: 2,
          right: 6,
          fontSize: 9,
          color: "#64748b",
          fontWeight: 700,
          textTransform: "uppercase",
        }}
      >
        {unit}
      </div>
    </div>
  );
};
