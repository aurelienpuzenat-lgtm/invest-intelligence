import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { fmtDate, fmtDateTime, fmtWeight } from "../lib/format";

interface Scenario { id: "optimiste" | "central" | "pessimiste"; label: string; price: number; changePct: number; hypothesis: string; invalidation: string }
interface Zone { id: string; label: string; price: number; distancePct: number; note: string }
interface Tag { id: string; label: string; tone: "positif" | "neutre" | "prudence"; detail: string }
interface Result {
  last: number; lastDay: string; points: number; firstDay: string; volatility: number; horizonMonths: number; historicalHitRate: number | null;
  scenarios: Scenario[]; zones: Zone[]; tags: Tag[]; trend: "haussiere" | "baissiere" | "neutre" | "inconnue";
}
interface Row {
  key: string; name: string; symbol: string; kind: "stock" | "crypto"; held: boolean; origin: "detenu" | "suivi" | "pepite"; weight: number | null; score: number | null;
  chart: Array<{ day: string; close: number }>;
  currency: string | null; source: string | null; fetchedAt: string | null; status: "ok" | "pending" | "no-source" | "short" | "error"; reason: string | null; result: Result | null;
}
interface JobRun { startedAt: string; finishedAt: string | null; status: "ok" | "error" | "running"; message: string | null }
interface Resp { hasPepites: boolean; hasTwelveDataKey: boolean; lastRun: JobRun | null; refreshing: boolean; lastRefresh: { at: string; message: string } | null; pending: number; horizonMonths: number; rows: Row[] }

const TAG_CLS: Record<Tag["tone"], string> = { positif: "bg-up/15 text-up", neutre: "bg-panel2 text-text", prudence: "bg-warn/15 text-warn" };
const SC_CLS: Record<Scenario["id"], string> = { optimiste: "text-up", central: "text-text", pessimiste: "text-down" };
const TREND: Record<Result["trend"], string> = { haussiere: "Haussière", baissiere: "Baissière", neutre: "Sans direction nette", inconnue: "Historique trop court" };

const price = (n: number, cur: string | null) => {
  const d = n >= 100 ? 2 : n >= 1 ? 2 : 6;
  try {
    return n.toLocaleString("fr-FR", { style: "currency", currency: cur ?? "EUR", maximumFractionDigits: d });
  } catch {
    return `${n.toLocaleString("fr-FR", { maximumFractionDigits: d })} ${cur ?? ""}`;
  }
};
const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`;

export default function OpportunitesPage() {
  const qc = useQueryClient();
  const [h, setH] = useState(3);
  const [onlySignals, setOnlySignals] = useState(false);
  const [origin, setOrigin] = useState<"" | Row["origin"]>("");
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["opportunities", h],
    queryFn: () => api<Resp>(`/api/opportunities?h=${h}`),
    refetchInterval: (query) => (query.state.data?.refreshing ? 8000 : false),
  });

  const refresh = async () => {
    await api("/api/opportunities/refresh", { body: {} });
    await qc.invalidateQueries({ queryKey: ["opportunities"] });
  };

  if (q.isLoading) return <div className="text-muted">Chargement…</div>;
  if (q.isError) return <div className="card text-down">{(q.error as Error).message}</div>;
  const d = q.data!;
  const ok = d.rows.filter((r) => r.result);
  const shown = ok.filter((r) => (!onlySignals || r.result!.tags.some((t) => t.tone === "positif")) && (!origin || r.origin === origin));
  const count = (o: Row["origin"]) => ok.filter((r) => r.origin === o).length;
  const others = d.rows.filter((r) => !r.result);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Opportunités du moment</h1>
        <p className="max-w-3xl text-sm text-muted">
          Pour chaque titre que tu détiens ou suis : trois scénarios de prix, les zones de prix à surveiller et ce qui remettrait chaque scénario en cause.
          Tout est calculé à partir de l'historique réel des cours sur un an, sans prévision : personne ne connaît le cours futur, et ces chiffres ne
          garantissent rien.
        </p>
      </div>

      <div className="card flex flex-wrap items-center justify-between gap-3 text-sm">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2">
            Horizon
            <select className="input w-auto" value={h} onChange={(e) => setH(Number(e.target.value))}>
              <option value={1}>1 mois</option>
              <option value={3}>3 mois</option>
              <option value={6}>6 mois</option>
              <option value={12}>1 an</option>
            </select>
          </label>
          <div className="flex gap-1">
            {([["", `Tous (${ok.length})`], ["detenu", `Détenus (${count("detenu")})`], ["suivi", `Suivis (${count("suivi")})`], ["pepite", `Pépites (${count("pepite")})`]] as const).map(([v, l]) => (
              <button key={v} className={`rounded-lg border px-2.5 py-1 text-xs ${origin === v ? "border-text bg-panel2" : "border-line text-muted hover:bg-panel2"}`} onClick={() => setOrigin(v)}>{l}</button>
            ))}
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={onlySignals} onChange={(e) => setOnlySignals(e.target.checked)} />
            Seulement les titres avec un signal favorable
          </label>
        </div>
        <div className="flex items-center gap-3">
          {d.lastRun && !d.refreshing && (
            <span className={`text-xs ${d.lastRun.status === "error" ? "text-down" : "text-muted"}`}>
              {d.lastRun.status === "error" ? "Dernière mise à jour en échec" : "Dernière mise à jour"} le {fmtDateTime(d.lastRun.finishedAt ?? d.lastRun.startedAt)} : {d.lastRun.message}
            </span>
          )}
          <button className="btn" disabled={d.refreshing} onClick={() => void refresh()}>{d.refreshing ? "Téléchargement des cours…" : "Actualiser"}</button>
        </div>
        {d.refreshing && <p className="w-full text-xs text-muted">Un an de cours par titre, environ 8 secondes par action avec l'offre gratuite. La page se met à jour toute seule.</p>}
        {!d.hasPepites && (
          <p className="w-full text-xs text-muted">
            Les pépites apparaîtront ici après leur première analyse : ouvre <Link className="underline" to="/pepites">Pépites du marché</Link> et suis l'étape indiquée.
          </p>
        )}
      </div>

      <Method />

      {shown.length === 0 && !d.refreshing && <div className="card text-muted">Aucun titre à afficher pour l'instant.</div>}

      <div className="space-y-3">
        {shown.map((r) => (
          <Card key={r.key} r={r} open={open === r.key} onToggle={() => setOpen(open === r.key ? null : r.key)} />
        ))}
      </div>

      {others.length > 0 && (
        <div className="card text-sm">
          <h2 className="font-medium">Sans scénario pour l'instant</h2>
          <ul className="mt-2 space-y-1 text-muted">
            {others.map((r) => (
              <li key={r.key}>
                <span className="text-text">{r.name}</span> ({r.symbol}) :{" "}
                <span className={r.status === "error" ? "text-down" : ""}>{r.status === "pending" ? "cours en cours de téléchargement." : r.reason}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">
            Pour ajouter une action non détenue, utilise la liste de suivi dans <Link className="underline" to="/analyse">Analyse des actions</Link> ou dans{" "}
            <Link className="underline" to="/pepites">Pépites du marché</Link>.
          </p>
        </div>
      )}
    </div>
  );
}

function Card({ r, open, onToggle }: { r: Row; open: boolean; onToggle: () => void }) {
  const x = r.result!;
  const cur = r.currency;
  return (
    <div className="card">
      <button className="flex w-full flex-wrap items-start justify-between gap-3 text-left" onClick={onToggle}>
        <div>
          <div className="font-medium">
            {r.name} <span className="text-xs text-muted">{r.symbol}</span>
          </div>
          <div className="text-xs text-muted">
            {r.origin === "detenu" ? `Détenu${r.weight !== null ? ` · ${fmtWeight(r.weight)} du portefeuille` : ""}` : r.origin === "suivi" ? "Liste de suivi" : "Pépite du marché (non détenue)"}
            {r.score !== null && ` · note ${r.score}/100`} · tendance : {TREND[x.trend].toLowerCase()}
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {x.tags.map((t) => (
              <span key={t.id} title={t.detail} className={`rounded-lg px-2 py-0.5 text-xs ${TAG_CLS[t.tone]}`}>{t.label}</span>
            ))}
          </div>
        </div>
        <div className="hidden md:block"><Chart r={r} small /></div>
        <div className="grid grid-cols-3 gap-4 text-right">
          {x.scenarios.map((s) => (
            <div key={s.id}>
              <div className="text-xs text-muted">{s.label}</div>
              <div className={`font-medium tabular-nums ${SC_CLS[s.id]}`}>{price(s.price, cur)}</div>
              <div className="text-xs text-muted tabular-nums">{s.id === "central" ? `au ${fmtDate(x.lastDay)}` : pct(s.changePct)}</div>
            </div>
          ))}
        </div>
      </button>

      {open && (
        <div className="mt-4 grid gap-4 border-t border-line pt-4 text-sm lg:grid-cols-2">
          <div className="lg:col-span-2">
            <Chart r={r} />
            <p className="mt-1 text-[11px] text-muted">
              Cours de clôture sur un an. Pointillés : plus haut et plus bas des 3 derniers mois (conditions d'invalidation) et moyenne 200 séances. À droite :
              fourchette des scénarios à {x.horizonMonths === 12 ? "1 an" : `${x.horizonMonths} mois`}.
            </p>
          </div>
          <div>
            <h3 className="font-medium">Scénarios à {x.horizonMonths === 12 ? "1 an" : `${x.horizonMonths} mois`}</h3>
            <div className="mt-2 space-y-3">
              {x.scenarios.map((s) => (
                <div key={s.id}>
                  <div className={`font-medium ${SC_CLS[s.id]}`}>{s.label} : {price(s.price, cur)}{s.id !== "central" && ` (${pct(s.changePct)})`}</div>
                  <div className="text-xs text-muted">{s.hypothesis}</div>
                  <div className="text-xs"><span className="text-muted">Condition d'invalidation : </span>{s.invalidation}</div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-xs text-muted">
              Volatilité annuelle constatée : {(x.volatility * 100).toLocaleString("fr-FR", { maximumFractionDigits: 0 })} %.
              {x.historicalHitRate !== null &&
                ` Contrôle sur l'historique : ${Math.round(x.historicalHitRate * 100)} % des variations passées sur la même durée sont restées entre les scénarios pessimiste et optimiste.`}
            </p>
          </div>
          <div>
            <h3 className="font-medium">Zones de prix à surveiller</h3>
            <table className="data mt-2">
              <tbody>
                {x.zones.map((z) => (
                  <tr key={z.id}>
                    <td>
                      <div>{z.label}</div>
                      <div className="text-xs text-muted">{z.note}</div>
                    </td>
                    <td className="text-right tabular-nums">{price(z.price, cur)}</td>
                    <td className={`text-right text-xs tabular-nums ${z.distancePct >= 0 ? "text-up" : "text-down"}`}>{pct(z.distancePct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {x.tags.length > 0 && (
              <ul className="mt-3 space-y-1 text-xs">
                {x.tags.map((t) => (
                  <li key={t.id}><span className="font-medium">{t.label} :</span> <span className="text-muted">{t.detail}</span></li>
                ))}
              </ul>
            )}
          </div>
          <p className="text-xs text-muted lg:col-span-2">
            Source : {r.source}, {x.points} cours du {fmtDate(x.firstDay)} au {fmtDate(x.lastDay)}, téléchargés le {fmtDateTime(r.fetchedAt)}. Information
            générale, pas un conseil en investissement : aucun de ces scénarios n'est garanti.
          </p>
        </div>
      )}
    </div>
  );
}

/** Graphique des cours, zones à surveiller et cône des scénarios (SVG, sans bibliothèque). */
function Chart({ r, small }: { r: Row; small?: boolean }) {
  const x = r.result!;
  const pts = r.chart;
  if (pts.length < 2) return null;
  const W = small ? 180 : 900;
  const H = small ? 48 : 220;
  const pad = small ? 2 : 8;
  const histW = small ? W : W * 0.8;
  const zone = (id: string) => x.zones.find((z) => z.id === id)?.price ?? null;
  const opt = x.scenarios.find((s) => s.id === "optimiste")!.price;
  const pes = x.scenarios.find((s) => s.id === "pessimiste")!.price;
  const values = [...pts.map((p) => p.close), ...(small ? [] : [opt, pes])];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const y = (v: number) => pad + (H - 2 * pad) * (1 - (v - lo) / (hi - lo || 1));
  const xi = (i: number) => (i / (pts.length - 1)) * histW;
  const path = pts.map((p, i) => `${i ? "L" : "M"}${xi(i).toFixed(1)},${y(p.close).toFixed(1)}`).join(" ");
  const up = pts[pts.length - 1]!.close >= pts[0]!.close;
  const line = (v: number | null, color: string, label: string) =>
    v === null ? null : (
      <g key={label}>
        <line x1={0} x2={W} y1={y(v)} y2={y(v)} stroke={color} strokeDasharray="4 4" strokeWidth={1} opacity={0.7} />
        <text x={4} y={y(v) - 3} fill={color} fontSize={11}>{label}</text>
      </g>
    );
  const lastX = histW;
  const lastY = y(x.last);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={small ? "h-12 w-44" : "h-56 w-full"} preserveAspectRatio="none" role="img" aria-label={`Cours de ${r.name} sur un an`}>
      {!small && (
        <>
          {line(zone("resistance"), "#f59e0b", "Plus haut 3 mois")}
          {line(zone("support"), "#f59e0b", "Plus bas 3 mois")}
          {line(zone("sma200"), "#94a3b8", "Moyenne 200 séances")}
          <polygon points={`${lastX},${lastY} ${W},${y(opt)} ${W},${y(pes)}`} fill="#3b82f6" opacity={0.15} />
          <line x1={lastX} y1={lastY} x2={W} y2={y(opt)} stroke="#22c55e" strokeWidth={1.5} />
          <line x1={lastX} y1={lastY} x2={W} y2={lastY} stroke="#cbd5e1" strokeWidth={1.5} />
          <line x1={lastX} y1={lastY} x2={W} y2={y(pes)} stroke="#ef4444" strokeWidth={1.5} />
        </>
      )}
      <path d={path} fill="none" stroke={small ? (up ? "#22c55e" : "#ef4444") : "#3b82f6"} strokeWidth={small ? 1.5 : 2} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Method() {
  return (
    <details className="card text-sm">
      <summary className="cursor-pointer font-medium">Comment c'est calculé</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
        <li>Central : le dernier cours connu. On ne suppose ni hausse ni baisse.</li>
        <li>
          Optimiste et pessimiste : la fourchette dans laquelle le cours serait resté 8 fois sur 10 si les variations futures ressemblaient à celles de
          l'année passée. Les marchés peuvent sortir de cette fourchette, surtout lors d'une crise ou d'une annonce.
        </li>
        <li>Titres couverts : ceux que tu détiens, ta liste de suivi, et les 10 meilleures pépites du marché (note d'au moins 60/100).</li>
        <li>
          Cours des actions et ETF : ceux déjà enregistrés pour ton portefeuille, sinon Twelve Data (offre gratuite surtout américaine), sinon Yahoo Finance
          (gratuit, toutes places, service non officiel). La source utilisée est indiquée sous chaque titre. Cryptos : CoinGecko.
        </li>
        <li>Zones à surveiller : plus haut et plus bas sur un an et sur 3 mois, moyennes des 50 et 200 dernières séances.</li>
        <li>Conditions d'invalidation : le franchissement en clôture des extrêmes des 3 derniers mois.</li>
        <li>
          Signaux : « repli sur un titre bien noté » (note d'au moins 60/100 et cours 15 % ou plus sous son plus haut), tendance, proximité des plus hauts ou
          plus bas, forte volatilité. Ce sont des constats, pas des signaux d'achat ou de vente.
        </li>
      </ul>
    </details>
  );
}
