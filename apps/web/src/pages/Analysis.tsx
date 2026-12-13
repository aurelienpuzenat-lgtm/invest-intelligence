import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type AnalysisDetail, type AnalysisOverview, type AnalysisRow, type StockScore } from "../lib/api";
import { fmtDateTime, fmtWeight } from "../lib/format";

const BAND: Record<StockScore["band"], { label: string; cls: string }> = {
  solide: { label: "Profil solide sur ces critères", cls: "bg-up/15 text-up" },
  mitige: { label: "Profil mitigé", cls: "bg-warn/15 text-warn" },
  fragile: { label: "Profil fragile sur ces critères", cls: "bg-down/15 text-down" },
  insuffisant: { label: "Données insuffisantes pour noter", cls: "bg-panel2 text-muted" },
};
const GROUPS = ["Rentabilité", "Croissance", "Solidité financière", "Valorisation", "Tendance", "Risque"];
const fr = (n: number, d = 1) => n.toLocaleString("fr-FR", { maximumFractionDigits: d });

function ScoreBadge({ r }: { r: StockScore | null }) {
  if (!r) return <span className="text-xs text-muted">–</span>;
  const b = BAND[r.band];
  return <span className={`inline-block min-w-[3rem] rounded-lg px-2 py-1 text-center font-semibold tabular-nums ${b.cls}`}>{r.score ?? "?"}</span>;
}

function Bar({ v }: { v: number | null }) {
  if (v === null) return <span className="text-xs text-muted">n.d.</span>;
  const color = v >= 0.7 ? "bg-up" : v >= 0.5 ? "bg-warn" : "bg-down";
  return (
    <div className="h-1.5 w-14 rounded bg-bg" title={`${Math.round(v * 100)} / 100`}>
      <div className={`h-1.5 rounded ${color}`} style={{ width: `${Math.max(4, v * 100)}%` }} />
    </div>
  );
}

export default function AnalysisPage() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["analysis"],
    queryFn: () => api<AnalysisOverview>("/api/analysis"),
    refetchInterval: (query) => (query.state.data?.refreshing ? 4000 : false),
  });
  const [selected, setSelected] = useState<AnalysisRow | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = async () => {
    setError(null);
    try {
      await api("/api/analysis/refresh", { body: {} });
      await qc.invalidateQueries({ queryKey: ["analysis"] });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (q.isLoading) return <div className="text-muted">Chargement…</div>;
  if (q.isError) return <div className="card text-down">{(q.error as Error).message}</div>;
  const d = q.data!;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Analyse des actions</h1>
          <p className="max-w-3xl text-sm text-muted">
            Une note sur 100 qui résume 10 critères chiffrés publiés par les entreprises : rentabilité, croissance, dette, valorisation, tendance et risque.
            Elle sert à comparer et à repérer des points d'attention. Ce n'est pas une recommandation d'achat ou de vente.
          </p>
        </div>
        {d.hasKey && <button className="btn" disabled={d.refreshing} onClick={refresh}>{d.refreshing ? "Analyse en cours…" : "Analyser maintenant"}</button>}
      </div>
      {error && <div className="card text-sm text-down">{error}</div>}

      {!d.hasKey && (
        <div className="card border-warn/40">
          <h2 className="text-sm font-medium">Une clé gratuite est nécessaire</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted">
            <li>Crée un compte gratuit sur <a className="underline" href="https://finnhub.io/register" target="_blank" rel="noreferrer noopener">finnhub.io</a> (aucune carte bancaire).</li>
            <li>Copie ta clé API depuis ton tableau de bord Finnhub.</li>
            <li>Colle-la dans <Link className="underline" to="/parametres">Paramètres › Fournisseurs de données › Finnhub</Link>, puis reviens ici.</li>
          </ol>
        </div>
      )}

      {d.lastRefresh && /erreur/.test(d.lastRefresh.message) && (
        <div className="card border-warn/40 text-sm">
          <div className="font-medium text-warn">Dernière analyse ({fmtDateTime(d.lastRefresh.at)}) incomplète</div>
          <p className="mt-1 break-words text-muted">{d.lastRefresh.message}</p>
        </div>
      )}

      <Coverage d={d} />

      {d.hasKey && <WatchlistAdd />}

      <div className="card overflow-x-auto">
        <table className="data">
          <thead>
            <tr>
              <th>Note</th><th>Entreprise</th><th>Dans mon portefeuille</th>
              {GROUPS.map((g) => <th key={g}>{g}</th>)}
              <th>Données</th>
            </tr>
          </thead>
          <tbody>
            {d.rows.map((r) => (
              <tr key={`${r.symbol}-${r.instrumentId}-${r.watchId}`} className="cursor-pointer hover:bg-panel2" onClick={() => setSelected(r)}>
                <td><ScoreBadge r={r.result} /></td>
                <td>
                  <div className="font-medium">{r.name}</div>
                  <div className="text-xs text-muted">{r.symbol ?? "symbole inconnu"}{r.profile?.finnhubIndustry ? ` · ${r.profile.finnhubIndustry}` : ""}{r.profile?.country ? ` · ${r.profile.country}` : ""}</div>
                </td>
                <td className="text-sm">{r.held ? `Oui · ${fmtWeight(r.weight ?? 0)}` : <span className="text-muted">Liste de suivi</span>}</td>
                {GROUPS.map((g) => <td key={g}><Bar v={r.result?.groups.find((x) => x.group === g)?.score ?? null} /></td>)}
                <td className="text-xs text-muted">
                  {r.status === "ok" && `${fr((r.result?.coverage ?? 0) * 100, 0)} % des critères · ${fmtDateTime(r.fetchedAt)}`}
                  {r.status === "pending" && (d.refreshing ? "Téléchargement…" : "En attente d'actualisation")}
                  {r.status === "no-symbol" && <span className="text-warn">Symbole à indiquer</span>}
                  {r.status === "no-data" && <span className="text-warn">{r.reason ?? "Aucune donnée"}</span>}
                </td>
              </tr>
            ))}
            {d.rows.length === 0 && (
              <tr><td colSpan={10} className="py-6 text-center text-muted">
                Aucune action individuelle à analyser. {d.heldCount === 0 ? "Aucune position trouvée : importe un CSV ou synchronise un compte dans « Mon portefeuille »." : "Tes positions sont des ETF ou des cryptos (voir ci-dessus)."} Tu peux aussi ajouter une entreprise à ta liste de suivi avec la recherche ci-dessus.
              </td></tr>
            )}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-muted">
          Source : {d.source}. Données mises à jour une fois par jour.{d.lastRefresh ? ` Dernière actualisation : ${fmtDateTime(d.lastRefresh.at)} (${d.lastRefresh.message}).` : ""}
          {" "}Les ETF ne sont pas notés : ce sont des paniers de nombreuses entreprises.
        </p>
      </div>

      <Method />
      {selected && <DetailPanel row={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

function Coverage({ d }: { d: AnalysisOverview }) {
  const held = d.rows.filter((r) => r.held);
  const by = (st: AnalysisRow["status"]) => held.filter((r) => r.status === st).length;
  const parts = [
    `${d.heldCount} position(s) trouvée(s) dans ton portefeuille`,
    `${held.length} action(s) individuelle(s) analysable(s)`,
    d.skipped.etf ? `${d.skipped.etf} ETF ignoré(s) (paniers d'entreprises, non notés)` : null,
    d.skipped.crypto ? `${d.skipped.crypto} crypto(s) ignorée(s) (voir la rubrique Cryptomonnaies)` : null,
    d.skipped.other ? `${d.skipped.other} autre(s) actif(s) ignoré(s)` : null,
    by("ok") ? `${by("ok")} notée(s)` : null,
    by("pending") ? `${by("pending")} en attente d'analyse` : null,
    by("no-data") ? `${by("no-data")} sans données Finnhub` : null,
    by("no-symbol") ? `${by("no-symbol")} dont le symbole est inconnu (clique sur la ligne pour l'indiquer)` : null,
  ].filter(Boolean);
  return <p className="text-sm text-muted">{parts.join(" · ")}.</p>;
}

function WatchlistAdd() {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 400);
    return () => clearTimeout(t);
  }, [q]);
  const res = useQuery({
    queryKey: ["analysis-search", debounced],
    queryFn: () => api<Array<{ symbol: string; description: string; type: string }>>(`/api/analysis/search?q=${encodeURIComponent(debounced)}`),
    enabled: debounced.length >= 2,
  });
  const add = async (symbol: string, name: string) => {
    await api("/api/watchlist", { body: { symbol, name } });
    setQ("");
    await qc.invalidateQueries({ queryKey: ["analysis"] });
  };
  return (
    <div className="card">
      <h2 className="text-sm font-medium">Ajouter une entreprise à ma liste de suivi</h2>
      <input className="input mt-2 max-w-md" placeholder="Nom ou symbole (ex. Air Liquide, AAPL, MC.PA)" value={q} onChange={(e) => setQ(e.target.value)} />
      {res.isError && <p className="mt-2 text-sm text-down">{(res.error as Error).message}</p>}
      {res.data && debounced.length >= 2 && (
        <ul className="mt-2 max-h-64 max-w-md divide-y divide-line overflow-auto rounded-lg border border-line">
          {res.data.length === 0 && <li className="px-3 py-2 text-sm text-muted">Aucun résultat.</li>}
          {res.data.map((r) => (
            <li key={r.symbol} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <span><span className="font-medium">{r.symbol}</span> <span className="text-muted">{r.description}</span></span>
              <button className="btn-ghost py-1" onClick={() => void add(r.symbol, r.description)}>Suivre</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Method() {
  return (
    <details className="card">
      <summary className="cursor-pointer text-sm font-medium">Comment la note est calculée</summary>
      <div className="mt-2 space-y-2 text-sm text-muted">
        <p>
          Chaque critère rapporte de 0 point au maximum indiqué, selon une règle linéaire affichée dans la fiche de chaque entreprise.
          Poids : rentabilité 25, croissance 20, solidité financière 20, valorisation 15, tendance du cours 10, risque 10.
        </p>
        <p>
          Si un critère n'est pas publié (fréquent pour les banques ou les sociétés hors États-Unis), il est exclu et la note est recalculée sur les critères disponibles.
          En dessous de 50 % de critères disponibles, aucune note n'est donnée.
        </p>
        <p>
          Limites : les données décrivent le passé, elles peuvent être incomplètes ou en retard, et la note ne tient compte ni de l'actualité, ni du secteur, ni de ta situation.
          Un même ratio peut être normal dans un secteur et inquiétant dans un autre.
        </p>
      </div>
    </details>
  );
}

function DetailPanel({ row, onClose }: { row: AnalysisRow; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["analysis-detail", row.symbol],
    queryFn: () => api<AnalysisDetail>(`/api/analysis/stock/${encodeURIComponent(row.symbol!)}`),
    enabled: !!row.symbol,
  });
  const [sym, setSym] = useState(row.symbol ?? "");
  const [msg, setMsg] = useState<string | null>(null);

  const saveSymbol = async () => {
    if (!row.instrumentId) return;
    try {
      await api(`/api/analysis/instrument/${row.instrumentId}`, { method: "PUT", body: { symbol: sym.trim() || null } });
      setMsg("Symbole enregistré. Clique sur « Actualiser les données ».");
      await qc.invalidateQueries({ queryKey: ["analysis"] });
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  const unwatch = async () => {
    if (!row.watchId) return;
    await api(`/api/watchlist/${row.watchId}`, { method: "DELETE" });
    await qc.invalidateQueries({ queryKey: ["analysis"] });
    onClose();
  };

  const r = q.data?.result ?? row.result;
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/50" onClick={onClose}>
      <div className="h-full w-full max-w-xl overflow-y-auto border-l border-line bg-panel p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{q.data?.profile?.name ?? row.name}</h2>
            <div className="text-xs text-muted">
              {row.symbol ?? "symbole inconnu"}
              {q.data?.profile?.exchange ? ` · ${q.data.profile.exchange}` : ""}
              {q.data?.profile?.finnhubIndustry ? ` · ${q.data.profile.finnhubIndustry}` : ""}
            </div>
          </div>
          <button className="text-muted" onClick={onClose} aria-label="Fermer">✕</button>
        </div>

        {q.isLoading && <p className="mt-4 text-sm text-muted">Téléchargement des indicateurs…</p>}
        {q.isError && <p className="mt-4 text-sm text-down">{(q.error as Error).message}</p>}

        {r && (
          <>
            <div className="mt-4 flex items-center gap-3">
              <span className={`rounded-xl px-3 py-2 text-2xl font-semibold tabular-nums ${BAND[r.band].cls}`}>{r.score ?? "–"}<span className="text-sm font-normal"> / 100</span></span>
              <div>
                <div className="text-sm">{BAND[r.band].label}</div>
                <div className="text-xs text-muted">{fr(r.coverage * 100, 0)} % des critères disponibles</div>
              </div>
            </div>
            <table className="data mt-4">
              <thead><tr><th>Critère</th><th className="text-right">Valeur</th><th className="text-right">Points</th></tr></thead>
              <tbody>
                {r.criteria.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <div>{c.label}</div>
                      <div className="text-xs text-muted">{c.group} · {c.rule}</div>
                    </td>
                    <td className="whitespace-nowrap text-right tabular-nums">{c.value === null ? <span className="text-muted">non publié</span> : `${fr(c.value, 2)}${c.unit === "%" ? " %" : ""}`}</td>
                    <td className="whitespace-nowrap text-right tabular-nums">{c.score === null ? <span className="text-muted">exclu</span> : `${fr(c.score * c.weight)} / ${fr(c.weight)}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        {q.data && (
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div><dt className="text-xs text-muted">Capitalisation</dt><dd>{q.data.facts.marketCap !== null ? `${fr(q.data.facts.marketCap / 1000)} Md ${q.data.profile?.currency ?? ""}` : "–"}</dd></div>
            <div><dt className="text-xs text-muted">Rendement du dividende</dt><dd>{q.data.facts.dividendYield !== null ? `${fr(q.data.facts.dividendYield, 2)} %` : "–"}</dd></div>
            <div><dt className="text-xs text-muted">Plus haut 52 semaines</dt><dd>{q.data.facts.high52 !== null ? `${fr(q.data.facts.high52, 2)} ${q.data.profile?.currency ?? ""}` : "–"}</dd></div>
            <div><dt className="text-xs text-muted">Plus bas 52 semaines</dt><dd>{q.data.facts.low52 !== null ? `${fr(q.data.facts.low52, 2)} ${q.data.profile?.currency ?? ""}` : "–"}</dd></div>
          </dl>
        )}

        {q.data && (
          <p className={`mt-4 text-xs ${q.data.stale ? "text-warn" : "text-muted"}`}>
            Source : {q.data.source}, données du {fmtDateTime(q.data.fetchedAt)}.{q.data.stale && q.data.error ? ` Actualisation impossible (${q.data.error}).` : ""}
            {q.data.profile?.weburl && <> · <a className="underline" href={q.data.profile.weburl} target="_blank" rel="noreferrer noopener">Site de l'entreprise</a></>}
          </p>
        )}

        {row.held && row.instrumentId && (
          <div className="mt-6 rounded-lg border border-line p-3">
            <div className="text-xs text-muted">
              {row.symbolGuessed ? "Symbole déduit automatiquement de la place de cotation. " : ""}
              S'il ne correspond pas à la bonne entreprise, indique le symbole Finnhub (ex. AAPL, MC.PA pour Paris, SAP.DE pour Francfort).
            </div>
            <div className="mt-2 flex gap-2">
              <input className="input max-w-[12rem]" value={sym} onChange={(e) => setSym(e.target.value.toUpperCase())} />
              <button className="btn-ghost" onClick={saveSymbol}>Enregistrer</button>
            </div>
            {msg && <p className="mt-2 text-xs text-muted">{msg}</p>}
          </div>
        )}
        {row.watchId && <button className="btn-ghost mt-6" onClick={unwatch}>Retirer de ma liste de suivi</button>}
      </div>
    </div>
  );
}
