import { AreaSeries, ColorType, createChart, LineSeries, type IChartApi, type UTCTimestamp } from "lightweight-charts";
import { useEffect, useRef } from "react";

interface Props {
  points: Array<{ date: string; value: number; invested: number }>;
}

/** Courbe de la valeur du portefeuille et du capital investi (coût de revient). */
export default function ValueChart({ points }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = createChart(ref.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#8b95a8", fontFamily: "Inter, system-ui, sans-serif" },
      grid: { vertLines: { color: "#1b2336" }, horzLines: { color: "#1b2336" } },
      rightPriceScale: { borderColor: "#253049" },
      timeScale: { borderColor: "#253049" },
      localization: { locale: "fr-FR", priceFormatter: (p: number) => `${Math.round(p).toLocaleString("fr-FR")} €` },
      crosshair: { mode: 1 },
    });
    const value = chart.addSeries(AreaSeries, {
      lineColor: "#4f8cff",
      topColor: "rgba(79,140,255,0.35)",
      bottomColor: "rgba(79,140,255,0.02)",
      lineWidth: 2,
      title: "Valeur",
    });
    const invested = chart.addSeries(LineSeries, { color: "#8b95a8", lineWidth: 1, lineStyle: 2, title: "Investi" });
    const toTime = (d: string) => (Date.parse(`${d}T00:00:00Z`) / 1000) as UTCTimestamp;
    value.setData(points.map((p) => ({ time: toTime(p.date), value: p.value })));
    invested.setData(points.map((p) => ({ time: toTime(p.date), value: p.invested })));
    chart.timeScale().fitContent();
    chartRef.current = chart;
    return () => chart.remove();
  }, [points]);

  return <div ref={ref} className="h-72 w-full md:h-80" />;
}
