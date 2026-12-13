import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import Allocation from "../components/Allocation";
import Stat from "../components/Stat";
import ValueChart from "../components/ValueChart";
import { api, type Dashboard, type HistoryResponse, type Period, type Position } from "../lib/api";
import { fmtDateTime, fmtEur, fmtPct, fmtSigned, PERIOD_LABELS, tone } from "../lib/format";

const PERIODS: Period[] = ["1D", "7D", "1M", "3M", "6M", "1Y", "3Y", "ALL"];

export default function DashboardPage() {
  const [period, setPeriod] = useState<Period>("1Y");
  const dash = useQuery({ queryKey: ["dashboard"], queryFn: () => api<Dashboard>("/api/dashboard"), refetchInterval: 5 * 60_000 });
  const hist = useQuery({ queryKey: ["history", period], queryFn: () => api<HistoryResponse>(`/api/history?period=${period}`) });

  if (dash.isLoading) return <p className="text-muted">Calcul du patrimoine…</p>;
  if (dash.isError || !dash.data) return <p className="text-down">Erreur : {(dash.error as Error)?.message}</p>;
  const d = dash.data;

  if (d.empty) {
    return (
      <div className="card max-w-xl">
        <h1 className="text-xl font-semibold">Bienvenue</h1>
        <p className="mt-2 text-sm text-muted">
          Aucune transaction pour l'instant. Commence par importer l'export CSV de Trading 212 ou de Bitpanda, ou par ajouter une clé API en lecture seule.
        </p>
        <Link to="/portefeuille" className="btn mt-4">Importer mes données</Link>
      </div>
    );
  }

  const perf = hist.data?.performance;
  const t = d.totals;
  const estimated = d.dataQuality.estimatedPositions;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">Mon patrimoine</h1>
          <p className="text-xs text-muted">Calculé le {fmtDateTime(d.asOf)} · hors liquidités non investies · montants en euros</p>
        </div>
      </div>

      {d.warnings.length > 0 && (
        <div className="card border-warn/40 bg-warn/5">
          <div className="text-sm font-medium text-warn">Seuils de ton profil dépassés</div>
          <ul className="mt-1 list-disc pl-5 text-sm text-muted">
            {d.warnings.map((w) => <li key={w}>{w}</li>)}
          </ul>
          <p className="mt-2 text-xs text-muted">Signalement factuel par rapport aux seuils réglés dans Paramètres, pas une recommandation.</p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Valeur totale" value={fmtEur(t.value)} sub={estimated.length ? `${estimated.length} ligne(s) au cours estimé` : "Cours de marché"} />
        <Stat label="Montant investi (coût de revient)" value={fmtEur(t.costBasis)} sub={`Apports nets : ${fmtEur(t.deposits - t.withdrawals)}`} />
        <Stat label="Plus-value latente" value={fmtSigned(t.unrealizedPnl)} className={tone(t.unrealizedPnl)} sub={fmtPct(t.unrealizedPct)} />
        <Stat
          label="Gain total"
          value={fmtSigned(t.totalGain)}
          className={tone(t.totalGain)}
          sub={`Réalisé ${fmtEur(t.realizedPnl)} · dividendes ${fmtEur(t.dividends)} · intérêts ${fmtEur(t.interest)}`}
        />
      </div>

      <div className="card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-medium">Évolution du patrimoine</div>
            {perf ? (
              <div className="mt-1 text-sm">
                <span className={`font-semibold ${tone(perf.pnl)}`}>{fmtSigned(perf.pnl)}</span>
                <span className="text-muted"> · performance {fmtPct(perf.twr)} </span>
                <span className="text-xs text-muted" title="Rendement pondéré par le temps : neutralise l'effet des achats et des ventes.">(TWR)</span>
                {perf.estimated && <span className="ml-2 text-xs text-warn">contient des valeurs estimées</span>}
              </div>
            ) : (
              <div className="mt-1 text-sm text-muted">Performance non calculable sur cette période.</div>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {PERIODS.map((p) => (
              <button
                key={p}
                onClick={() => setPeriod(p)}
                className={`rounded-md px-2.5 py-1 text-xs ${p === period ? "bg-accent text-white" : "bg-panel2 text-muted hover:text-text"}`}
              >
                {PERIOD_LABELS[p]}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-3">
          {hist.isLoading ? <div className="h-72 animate-pulse rounded-lg bg-panel2" /> : <ValueChart points={hist.data?.points ?? []} />}
        </div>
        {period === "1D" && (
          <p className="mt-2 text-xs text-muted">
            La vue 24 h compare la clôture de la veille au dernier cours fourni par tes courtiers ; il n'y a pas de cours intrajournaliers gratuits.
          </p>
        )}
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <Allocation title="Par plateforme" slices={d.allocation.platform} />
        <Allocation title="Par catégorie d'actifs" slices={d.allocation.assetClass} />
        <Allocation title="Répartition géographique" slices={d.allocation.country} note="Pays d'émission déduit de l'ISIN pour les actions ; l'exposition réelle des ETF sera analysée en phase 2." />
        <Allocation title="Répartition sectorielle" slices={d.allocation.sector} note="Les secteurs arrivent en phase 2 ; tu peux déjà les saisir à la main dans Mon portefeuille." />
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <Ranking title="Meilleures performances" items={d.best} />
        <Ranking title="Moins bonnes performances" items={d.worst} />
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="card">
          <h3 className="text-sm font-medium">Dividendes perçus (nets)</h3>
          {d.dividendsByYear.length === 0 ? (
            <p className="mt-3 text-sm text-muted">Aucun dividende enregistré.</p>
          ) : (
            <table className="data mt-2">
              <tbody>
                {d.dividendsByYear.map((y) => (
                  <tr key={y.year}><td>{y.year}</td><td className="text-right tabular-nums">{fmtEur(y.amount)}</td></tr>
                ))}
                <tr><td className="font-medium">Total</td><td className="text-right font-medium tabular-nums">{fmtEur(t.dividends)}</td></tr>
              </tbody>
            </table>
          )}
        </div>
        <DataQuality d={d} />
      </div>
    </div>
  );
}

function Ranking({ title, items }: { title: string; items: Position[] }) {
  return (
    <div className="card">
      <h3 className="text-sm font-medium">{title}</h3>
      {items.length === 0 ? (
        <p className="mt-3 text-sm text-muted">Pas assez de cours de marché pour classer les lignes.</p>
      ) : (
        <table className="data mt-2">
          <tbody>
            {items.map((p) => (
              <tr key={p.instrumentId}>
                <td className="max-w-0 truncate">{p.name}</td>
                <td className="text-right tabular-nums">{fmtEur(p.value)}</td>
                <td className={`w-24 text-right tabular-nums ${tone(p.unrealizedPct)}`}>{fmtPct(p.unrealizedPct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function DataQuality({ d }: { d: Dashboard }) {
  const q = d.dataQuality;
  return (
    <div className="card">
      <h3 className="text-sm font-medium">Fraîcheur des données</h3>
      <ul className="mt-2 space-y-1.5 text-sm">
        {q.accounts.map((a) => (
          <li key={a.id} className="flex justify-between gap-3">
            <span className="text-muted">{a.name} ({a.platform === "trading212" ? "Trading 212" : "Bitpanda"})</span>
            <span className="text-right">{a.hasKey ? `API · ${fmtDateTime(a.lastSyncAt)}` : "Import CSV"}</span>
          </li>
        ))}
        {q.jobs.filter((j) => j.job === "prices").map((j) => (
          <li key={j.job} className="flex justify-between gap-3">
            <span className="text-muted">Cours de clôture</span>
            <span className={j.status === "error" ? "text-down" : ""}>{fmtDateTime(j.started_at)} · {j.status === "ok" ? "OK" : j.status === "running" ? "en cours" : "erreur"}</span>
          </li>
        ))}
      </ul>
      {q.estimatedPositions.length > 0 && (
        <p className="mt-3 text-xs text-warn">
          Cours estimé (dernier prix de transaction) pour : {q.estimatedPositions.join(", ")}. Ajoute une clé Twelve Data gratuite dans Paramètres ou corrige la source dans Mon portefeuille.
        </p>
      )}
      {q.missingFx.length > 0 && <p className="mt-2 text-xs text-warn">Taux de change manquants : {q.missingFx.join(", ")}.</p>}
    </div>
  );
}
