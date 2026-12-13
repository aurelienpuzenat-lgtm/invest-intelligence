import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import type { Slice } from "../lib/api";
import { fmtEur, fmtWeight } from "../lib/format";

const COLORS = ["#4f8cff", "#22c55e", "#f59e0b", "#a855f7", "#06b6d4", "#ef4444", "#84cc16", "#ec4899", "#64748b"];

export default function Allocation({ title, slices, note }: { title: string; slices: Slice[]; note?: string }) {
  const top = slices.slice(0, 8);
  const rest = slices.slice(8).reduce((s, x) => s + x.value, 0);
  const data = rest > 0 ? [...top, { label: "Autres", value: rest, weight: rest / slices.reduce((s, x) => s + x.value, 0) }] : top;
  return (
    <div className="card">
      <h3 className="text-sm font-medium">{title}</h3>
      {data.length === 0 ? (
        <p className="mt-6 text-sm text-muted">Aucune donnée.</p>
      ) : (
        <div className="mt-2 flex items-center gap-4">
          <div className="h-36 w-36 shrink-0">
            <ResponsiveContainer>
              <PieChart>
                <Pie data={data} dataKey="value" nameKey="label" innerRadius={42} outerRadius={66} stroke="#121826" strokeWidth={2}>
                  {data.map((_, i) => (
                    <Cell key={i} fill={COLORS[i % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(v) => fmtEur(Number(v))}
                  contentStyle={{ background: "#182032", border: "1px solid #253049", borderRadius: 8, color: "#e6eaf2" }}
                  itemStyle={{ color: "#e6eaf2" }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <ul className="min-w-0 flex-1 space-y-1.5 text-sm">
            {data.map((s, i) => (
              <li key={s.label} className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: COLORS[i % COLORS.length] }} />
                <span className="truncate text-muted">{s.label}</span>
                <span className="ml-auto tabular-nums">{fmtWeight(s.weight)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {note && <p className="mt-3 text-xs text-muted">{note}</p>}
    </div>
  );
}
