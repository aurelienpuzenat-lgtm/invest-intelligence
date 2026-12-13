import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, type PeriodPerf } from "../lib/api";
import { CLASS_LABELS, fmtDate, fmtDateTime, fmtEur, fmtPct, fmtQty, fmtSigned, fmtWeight, PERIOD_LABELS, tone } from "../lib/format";

interface AccountPosition {
  instrumentId: number; name: string; symbol: string | null; assetClass: string; quantity: number | null; value: number;
  costBasis: number | null; pnl: number | null; pnlPct: number | null; weight: number; estimated: boolean;
}
interface AccountView {
  id: number; platform: string; label: string; hasKey: boolean; lastSyncAt: string | null; lastSyncStatus: string | null; txCount: number; firstTx: string | null;
  valueSource: { kind: "api" | "historique" | "aucune"; label: string; asOf: string | null };
  investments: number; cash: number | null; cashDetail: Record<string, number> | null; cashSource: string | null; total: number;
  costBasis: number | null; unrealizedPnl: number | null; unrealizedPct: number | null; realizedPnl: number; dividends: number; interest: number;
  fees: number; deposits: number; withdrawals: number; periods: PeriodPerf[]; positions: AccountPosition[]; notes: string[];
}
interface Overview {
  asOf: string;
  totals: { investments: number; cash: number; cashKnownFor: number; total: number; dividends: number; deposits: number; withdrawals: number };
  split: Array<{ id: number; label: string; total: number; weight: number }>;
  byClass: Array<{ label: string; value: number; weight: number }>;
  accounts: AccountView[];
}

const CASH_LABELS: Record<string, string> = { disponible: "disponibles", dansLesPies: "dans les pies", reserveOrdres: "réservées aux ordres" };
const SHOWN_PERIODS = ["1M", "3M", "1Y", "ALL"];
const COLORS = ["bg-[#3b82f6]", "bg-[#22c55e]", "bg-[#f59e0b]", "bg-[#a855f7]", "bg-[#ef4444]", "bg-[#14b8a6]"];

export default function ComptesPage() {
  const q = useQuery({ queryKey: ["accounts-overview"], queryFn: () => api<Overview>("/api/accounts/overview") });
  if (q.isLoading) return <div className="text-muted">Chargement…</div>;
  if (q.isError) return <div className="card text-down">{(q.error as Error).message}</div>;
  const d = q.data!;
  const n = d.accounts.length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Mes comptes</h1>
        <p className="max-w-3xl text-sm text-muted">
          Chaque compte séparément, avec ses placements, ses liquidités et sa performance, puis le total de tous tes comptes. Pour ajouter un compte,
          importer un fichier ou connecter une clé API, va dans <Link className="underline" to="/portefeuille">Mon portefeuille</Link>.
        </p>
      </div>

      {n === 0 ? (
        <div className="card text-muted">Aucun compte pour l'instant. Ajoute-en un dans Mon portefeuille.</div>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-4">
            <Stat label="Total de tes comptes" value={fmtEur(d.totals.total)} sub="placements + liquidités connues" big />
            <Stat label="Placements" value={fmtEur(d.totals.investments)} />
            <Stat
              label="Liquidités"
              value={d.totals.cashKnownFor ? fmtEur(d.totals.cash) : "Non disponible"}
              sub={d.totals.cashKnownFor < n ? `connues pour ${d.totals.cashKnownFor} compte(s) sur ${n}` : "tous comptes"}
            />
            <Stat label="Dividendes reçus" value={fmtEur(d.totals.dividends)} sub={`Dépôts nets : ${fmtEur(d.totals.deposits - d.totals.withdrawals)}`} />
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <Split title="Répartition entre tes comptes" items={d.split.map((s) => ({ label: s.label, value: s.total, weight: s.weight }))} />
            <Split title="Répartition par type de placement (liquidités comprises)" items={d.byClass} />
          </div>

          {d.accounts.map((a) => <AccountCard key={a.id} a={a} />)}
          <p className="text-xs text-muted">Calculé le {fmtDateTime(d.asOf)}. Valeurs en euros. Les performances passées ne préjugent pas des performances futures.</p>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, sub, big }: { label: string; value: string; sub?: string; big?: boolean }) {
  return (
    <div className="card">
      <div className="text-xs text-muted">{label}</div>
      <div className={`${big ? "text-2xl" : "text-xl"} mt-1 font-semibold tabular-nums`}>{value}</div>
      {sub && <div className="mt-1 text-xs text-muted">{sub}</div>}
    </div>
  );
}

function Split({ title, items }: { title: string; items: Array<{ label: string; value: number; weight: number }> }) {
  return (
    <div className="card">
      <h2 className="text-sm font-medium">{title}</h2>
      <div className="mt-3 flex h-3 overflow-hidden rounded bg-bg">
        {items.map((it, i) => <div key={it.label} className={COLORS[i % COLORS.length]} style={{ width: `${it.weight * 100}%` }} title={it.label} />)}
      </div>
      <ul className="mt-3 space-y-1 text-sm">
        {items.map((it, i) => (
          <li key={it.label} className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2"><span className={`inline-block h-2.5 w-2.5 rounded-sm ${COLORS[i % COLORS.length]}`} />{it.label}</span>
            <span className="tabular-nums">{fmtEur(it.value)} <span className="text-muted">· {fmtWeight(it.weight)}</span></span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AccountCard({ a }: { a: AccountView }) {
  const [all, setAll] = useState(false);
  const shown = all ? a.positions : a.positions.slice(0, 8);
  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{a.label}</h2>
          <div className="text-xs text-muted">
            Source : {a.valueSource.label}
            {a.valueSource.asOf && `, ${fmtDateTime(a.valueSource.asOf)}`}
            {a.txCount > 0 && ` · ${a.txCount} transaction(s) depuis le ${fmtDate(a.firstTx)}`}
            {!a.hasKey && " · pas de clé API"}
          </div>
        </div>
        <div className="text-right">
          <div className="text-xs text-muted">Total du compte</div>
          <div className="text-2xl font-semibold tabular-nums">{fmtEur(a.total)}</div>
        </div>
      </div>

      <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Fact label="Placements" value={fmtEur(a.investments)} />
        <Fact
          label="Liquidités"
          value={a.cash === null ? "Non disponible" : fmtEur(a.cash)}
          sub={
            a.cash !== null && a.cashDetail
              ? Object.entries(a.cashDetail).filter(([, v]) => v).map(([k, v]) => `${fmtEur(v)} ${CASH_LABELS[k] ?? k}`).join(" · ") || undefined
              : a.cashSource ?? undefined
          }
        />
        <Fact
          label="Plus-value latente"
          value={a.unrealizedPnl === null ? "Non disponible" : fmtSigned(a.unrealizedPnl)}
          sub={a.unrealizedPct !== null ? fmtPct(a.unrealizedPct) : undefined}
          cls={tone(a.unrealizedPnl)}
        />
        <Fact label="Gains réalisés et revenus" value={fmtSigned(a.realizedPnl + a.dividends + a.interest)} sub={`dont dividendes ${fmtEur(a.dividends)} · frais payés ${fmtEur(a.fees)}`} cls={tone(a.realizedPnl + a.dividends + a.interest)} />
      </div>

      {a.periods.length > 0 && (
        <div>
          <div className="text-xs text-muted">Performance d'après l'historique des transactions (pondérée par le temps, hors liquidités)</div>
          <div className="mt-1 flex flex-wrap gap-2">
            {a.periods.filter((p) => SHOWN_PERIODS.includes(p.period)).map((p) => (
              <span key={p.period} className="rounded-lg border border-line px-2 py-1 text-xs">
                {PERIOD_LABELS[p.period] ?? p.period} : <span className={tone(p.twr)}>{fmtPct(p.twr)}</span>
                {p.estimated && <span className="text-warn"> (estimée)</span>}
              </span>
            ))}
          </div>
        </div>
      )}

      {a.positions.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="data min-w-[640px]">
            <thead>
              <tr>
                <th>Placement</th><th className="text-right">Quantité</th><th className="text-right">Valeur</th><th className="text-right">+/- latente</th><th className="text-right">Poids dans le compte</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.instrumentId}>
                  <td>
                    <div className="font-medium">{p.name}</div>
                    <div className="text-xs text-muted">{[p.symbol, CLASS_LABELS[p.assetClass] ?? p.assetClass].filter(Boolean).join(" · ")}{p.estimated && <span className="text-warn"> · valeur estimée</span>}</div>
                  </td>
                  <td className="text-right tabular-nums">{p.quantity === null ? "–" : fmtQty(p.quantity)}</td>
                  <td className="text-right tabular-nums">{fmtEur(p.value)}</td>
                  <td className={`text-right tabular-nums ${tone(p.pnl)}`}>
                    {p.pnl === null ? "–" : fmtSigned(p.pnl)}
                    {p.pnlPct !== null && <div className="text-[11px]">{fmtPct(p.pnlPct)}</div>}
                  </td>
                  <td className="text-right tabular-nums">{fmtWeight(p.weight)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {a.positions.length > 8 && (
            <button className="btn-ghost mt-2 text-xs" onClick={() => setAll(!all)}>{all ? "Réduire" : `Voir les ${a.positions.length} placements`}</button>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted">Aucun placement dans ce compte.</p>
      )}

      {(a.notes.length > 0 || a.lastSyncStatus?.startsWith("Erreur")) && (
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-warn">
          {a.notes.map((n) => <li key={n}>{n}</li>)}
          {a.lastSyncStatus?.startsWith("Erreur") && <li>Dernière synchronisation : {a.lastSyncStatus}</li>}
        </ul>
      )}
    </div>
  );
}

function Fact({ label, value, sub, cls }: { label: string; value: string; sub?: string; cls?: string }) {
  return (
    <div className="rounded-lg border border-line p-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-0.5 font-medium tabular-nums ${cls ?? ""}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}
