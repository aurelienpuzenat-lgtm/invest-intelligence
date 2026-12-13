import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, type Criterion } from "../lib/api";
import { fmtDate, fmtDateTime } from "../lib/format";

interface GemScore { score: number | null; coverage: number; band: "solide" | "mitige" | "fragile" | "insuffisant"; criteria: Criterion[]; warnings: string[] }
interface GemRow {
  cik: number; name: string; ticker: string | null; loc: string | null; fiscalEnd: string; filingUrl: string;
  revenue: number; revenuePrev: number; growth: number; result: GemScore;
  marketCapMusd: number | null; size: "petite" | "moyenne" | null; industry: string | null; exchange: string | null;
}
interface JobRun { startedAt: string; finishedAt: string | null; status: "ok" | "error" | "running"; message: string | null }
interface PepitesResponse {
  lastRun: JobRun | null; accountEmail: string | null;
  source: string; capSource: string; hasFinnhubKey: boolean; secContact: string | null;
  filter: { minRevenue: number; maxRevenue: number; minGrowth: number }; maxCapMusd: number;
  refreshing: boolean; needsRefresh: boolean; lastError: { at: string; message: string } | null; fetchedAt: string | null;
  data: { year: number; universe: number; candidates: number; excludedLarge: number; enriched: boolean; rows: GemRow[] } | null;
}

const BAND_CLS: Record<GemScore["band"], string> = {
  solide: "bg-up/15 text-up",
  mitige: "bg-warn/15 text-warn",
  fragile: "bg-down/15 text-down",
  insuffisant: "bg-panel2 text-muted",
};
const usd = (n: number) =>
  Math.abs(n) >= 1e9 ? `${(n / 1e9).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} Md$` : `${(n / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: 0 })} M$`;
const pctTxt = (v: number | null, d = 0) => (v === null ? "n.d." : `${v > 0 ? "+" : ""}${v.toLocaleString("fr-FR", { maximumFractionDigits: d })} %`);

export default function PepitesPage() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["pepites"],
    queryFn: () => api<PepitesResponse>("/api/pepites"),
    refetchInterval: (query) => (query.state.data?.refreshing ? 5000 : false),
  });
  const [minScore, setMinScore] = useState(50);
  const [size, setSize] = useState<"" | "petite" | "moyenne">("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [added, setAdded] = useState<Record<string, boolean>>({});

  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (q.data?.data?.rows ?? []).filter(
      (r) => (r.result.score ?? 0) >= minScore && (!size || r.size === size) && (!s || `${r.name} ${r.ticker} ${r.industry ?? ""}`.toLowerCase().includes(s)),
    );
  }, [q.data, minScore, size, search]);

  const refresh = async () => {
    await api("/api/pepites/refresh", { body: {} });
    await qc.invalidateQueries({ queryKey: ["pepites"] });
  };
  const watch = async (r: GemRow) => {
    if (!r.ticker) return;
    await api("/api/watchlist", { body: { symbol: r.ticker.replace(/\./g, "-"), name: r.name } });
    setAdded((a) => ({ ...a, [r.ticker!]: true }));
    await qc.invalidateQueries({ queryKey: ["analysis"] });
  };

  if (q.isLoading) return <div className="text-muted">Chargement…</div>;
  if (q.isError) return <div className="card text-down">{(q.error as Error).message}</div>;
  const d = q.data!;
  const data = d.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Pépites du marché</h1>
        <p className="max-w-3xl text-sm text-muted">
          Des petites et moyennes entreprises cotées aux États-Unis dont les derniers comptes annuels officiels montrent une croissance rapide, notées sur 100
          selon des règles affichées. C'est une liste de pistes à étudier, pas une recommandation d'achat : une belle année passée ne garantit rien pour la
          suite, et les petites entreprises sont plus risquées et plus volatiles.
        </p>
      </div>

      <div className="card space-y-2 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div>
              Source : <span className="text-muted">{d.source}</span>
            </div>
            {data && (
              <div className="text-xs text-muted">
                Exercice {data.year} comparé à {data.year - 1} · analyse du {fmtDateTime(d.fetchedAt)} · {data.universe.toLocaleString("fr-FR")} entreprises
                examinées, {data.candidates} dans le filtre
                {data.excludedLarge > 0 && `, ${data.excludedLarge} écartée(s) car trop grande(s)`}
              </div>
            )}
          </div>
          <button className="btn" disabled={d.refreshing || !d.secContact} onClick={() => void refresh()}>
            {d.refreshing ? "Analyse en cours…" : "Relancer l'analyse"}
          </button>
        </div>
        <LastRun run={d.lastRun} refreshing={d.refreshing} fetchedAt={d.fetchedAt} />
        {d.refreshing && (
          <p className="text-xs text-muted">
            Téléchargement des comptes de plusieurs milliers d'entreprises : compte 1 à 3 minutes
            {d.hasFinnhubKey ? ", plus environ 1 minute pour les capitalisations boursières" : ""}. La page se met à jour toute seule.
          </p>
        )}
        {!d.hasFinnhubKey && (
          <p className="text-xs text-warn">
            Sans clé Finnhub, la capitalisation boursière n'est pas connue : la taille est seulement estimée par le chiffre d'affaires. Ajoute la clé gratuite dans{" "}
            <Link className="underline" to="/parametres">Paramètres</Link>.
          </p>
        )}
        {d.secContact && <SecContact initial={d.secContact} accountEmail={d.accountEmail} />}
      </div>

      {!d.secContact && (
        <div className="card border-warn/50 text-sm">
          <h2 className="font-medium">Une étape nécessaire pour lancer l'analyse</h2>
          <p className="mt-1 text-muted">
            La SEC (le gendarme de la Bourse américain) fournit ces données gratuitement, mais refuse les applications qui ne donnent pas d'adresse e-mail de
            contact. L'adresse n'est envoyée qu'à la SEC, dans chaque demande, et nulle part ailleurs.
          </p>
          <SecContact initial={null} accountEmail={d.accountEmail} open />
        </div>
      )}

      <Method d={d} />

      {!data && !d.refreshing && d.secContact && d.lastRun?.status !== "error" && <div className="card text-muted">Aucune analyse pour l'instant. Clique sur « Relancer l'analyse ».</div>}

      {data && (
        <div className="card overflow-x-auto">
          <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
            <input className="input max-w-xs" placeholder="Rechercher (nom, symbole, secteur)" value={search} onChange={(e) => setSearch(e.target.value)} />
            <label className="flex items-center gap-2">
              Note minimale
              <select className="input w-auto" value={minScore} onChange={(e) => setMinScore(Number(e.target.value))}>
                {[0, 50, 60, 70, 80].map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </label>
            {data.enriched && (
              <label className="flex items-center gap-2">
                Taille
                <select className="input w-auto" value={size} onChange={(e) => setSize(e.target.value as typeof size)}>
                  <option value="">Toutes</option>
                  <option value="petite">Petites (moins de 2 Md$)</option>
                  <option value="moyenne">Moyennes (2 à 10 Md$)</option>
                </select>
              </label>
            )}
            <span className="text-xs text-muted">{rows.length} entreprise(s)</span>
          </div>
          <table className="data">
            <thead>
              <tr>
                <th>Note</th>
                <th>Entreprise</th>
                <th className="text-right">Chiffre d'affaires</th>
                <th className="text-right">Croissance</th>
                <th className="text-right">Marge nette</th>
                <th className="text-right">Capitalisation</th>
                <th>Exercice clos le</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const nm = r.result.criteria.find((c) => c.id === "netMargin")?.value ?? null;
                return (
                  <Fragment key={r.cik}>
                    <tr className="cursor-pointer hover:bg-panel2" onClick={() => setOpen(open === r.cik ? null : r.cik)}>
                      <td>
                        <span className={`inline-block min-w-[3rem] rounded-lg px-2 py-1 text-center font-semibold tabular-nums ${BAND_CLS[r.result.band]}`}>{r.result.score}</span>
                      </td>
                      <td>
                        <div className="font-medium">{r.name}</div>
                        <div className="text-xs text-muted">
                          {r.ticker}
                          {r.exchange && ` · ${r.exchange}`}
                          {r.industry && ` · ${r.industry}`}
                          {r.result.warnings.length > 0 && <span className="ml-1 text-warn">· {r.result.warnings.length} point(s) d'attention</span>}
                        </div>
                      </td>
                      <td className="text-right tabular-nums">{usd(r.revenue)}</td>
                      <td className="text-right tabular-nums text-up">{pctTxt(r.growth * 100)}</td>
                      <td className={`text-right tabular-nums ${nm !== null && nm < 0 ? "text-down" : ""}`}>{pctTxt(nm, 1)}</td>
                      <td className="text-right tabular-nums">{r.marketCapMusd !== null ? usd(r.marketCapMusd * 1e6) : <span className="text-muted">n.d.</span>}</td>
                      <td className="whitespace-nowrap">{fmtDate(r.fiscalEnd)}</td>
                      <td className="text-right text-xs text-muted">{open === r.cik ? "▲" : "▼"}</td>
                    </tr>
                    {open === r.cik && (
                      <tr>
                        <td colSpan={8} className="bg-bg">
                          <Detail r={r} added={!!(r.ticker && added[r.ticker])} onWatch={() => void watch(r)} capSource={d.capSource} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="text-muted">Aucune entreprise avec ces filtres.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Detail({ r, added, onWatch, capSource }: { r: GemRow; added: boolean; onWatch: () => void; capSource: string }) {
  return (
    <div className="space-y-3 py-2 text-sm">
      <table className="data">
        <thead>
          <tr>
            <th>Critère</th>
            <th className="text-right">Valeur</th>
            <th className="text-right">Points</th>
            <th>Règle</th>
          </tr>
        </thead>
        <tbody>
          {r.result.criteria.map((c) => (
            <tr key={c.id}>
              <td>{c.label}</td>
              <td className="text-right tabular-nums">{c.value === null ? <span className="text-muted">n.d.</span> : pctTxt(c.value, 1)}</td>
              <td className="text-right tabular-nums">{c.score === null ? "–" : `${(c.score * c.weight).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} / ${c.weight}`}</td>
              <td className="text-xs text-muted">{c.rule}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-muted">
        Chiffre d'affaires : {usd(r.revenuePrev)} → {usd(r.revenue)} (exercice clos le {fmtDate(r.fiscalEnd)}). Source : comptes déposés à la SEC.{" "}
        {r.marketCapMusd !== null && `Capitalisation : ${capSource}.`}
      </p>
      {r.result.warnings.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-warn">
          {r.result.warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <a className="btn-ghost" href={r.filingUrl} target="_blank" rel="noreferrer">Voir le rapport officiel (SEC)</a>
        {r.ticker && (
          <button className="btn" disabled={added} onClick={onWatch}>
            {added ? "Ajoutée à ta liste de suivi" : "Ajouter à ma liste de suivi"}
          </button>
        )}
        {added && <Link className="btn-ghost" to="/analyse">Voir dans Analyse des actions</Link>}
      </div>
    </div>
  );
}

function Method({ d }: { d: PepitesResponse }) {
  return (
    <details className="card text-sm">
      <summary className="cursor-pointer font-medium">Comment la liste est construite</summary>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted">
        <li>
          Les comptes annuels officiels de toutes les sociétés qui publient à la SEC sont téléchargés (chiffre d'affaires sur deux ans, bénéfice, trésorerie
          générée par l'activité, bilan).
        </li>
        <li>
          On garde les entreprises cotées dont le chiffre d'affaires est compris entre {usd(d.filter.minRevenue)} et {usd(d.filter.maxRevenue)} et a progressé
          d'au moins {d.filter.minGrowth * 100} % sur un an.
        </li>
        <li>
          Si la clé Finnhub est renseignée, la capitalisation boursière est vérifiée pour les premières de la liste, et celles qui dépassent{" "}
          {(d.maxCapMusd / 1000).toLocaleString("fr-FR")} Md$ sont écartées.
        </li>
        <li>
          Note sur 100 : croissance du chiffre d'affaires (35 points), marge nette (25), trésorerie générée par l'activité (25), fonds propres par rapport au
          bilan (15). Les règles exactes s'affichent en cliquant sur une entreprise.
        </li>
      </ol>
      <p className="mt-2 text-xs text-muted">
        Limites : seulement les sociétés cotées aux États-Unis (les comptes européens n'ont pas encore de source gratuite équivalente), données annuelles
        (pas les derniers trimestres), et le cours de Bourse n'est pas pris en compte : une entreprise bien notée peut déjà être chère.
      </p>
    </details>
  );
}

function LastRun({ run, refreshing, fetchedAt }: { run: JobRun | null; refreshing: boolean; fetchedAt: string | null }) {
  if (refreshing) return <p className="text-xs text-muted">Analyse en cours{run?.status === "running" ? ` depuis ${fmtDateTime(run.startedAt)}` : ""}…</p>;
  if (!run) return <p className="text-xs text-muted">Aucune analyse lancée pour l'instant.</p>;
  if (run.status === "error")
    return (
      <p className="text-sm text-down">
        Dernière analyse en échec ({fmtDateTime(run.startedAt)}) : {run.message}
        {fetchedAt && <span className="text-muted"> Les résultats affichés datent de l'analyse réussie du {fmtDateTime(fetchedAt)}.</span>}
      </p>
    );
  return <p className="text-xs text-up">Dernière analyse réussie le {fmtDateTime(run.finishedAt ?? run.startedAt)} : {run.message}</p>;
}

function SecContact({ initial, accountEmail, open }: { initial: string | null; accountEmail: string | null; open?: boolean }) {
  const qc = useQueryClient();
  const [v, setV] = useState(initial ?? "");
  const [msg, setMsg] = useState<string | null>(null);
  const save = async (value: string) => {
    try {
      await api("/api/pepites/contact", { method: "PUT", body: { contact: value.trim() || null } });
      setMsg(value.trim() ? "Enregistré. Analyse lancée : compte 2 à 4 minutes." : "Adresse retirée.");
      await qc.invalidateQueries({ queryKey: ["pepites"] });
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  const form = (
    <>
      {accountEmail && !initial && (
        <button className="btn mt-2" onClick={() => void save(accountEmail)}>Utiliser mon e-mail de connexion ({accountEmail})</button>
      )}
      <div className="mt-2 flex max-w-md gap-2">
        <input className="input" type="email" placeholder="ou une autre adresse" value={v} onChange={(e) => setV(e.target.value)} />
        <button className="btn-ghost" disabled={!v.trim()} onClick={() => void save(v)}>OK</button>
      </div>
      {msg && <p className="mt-1 text-xs">{msg}</p>}
    </>
  );
  if (open) return form;
  return (
    <details className="text-xs text-muted">
      <summary className="cursor-pointer">E-mail de contact transmis à la SEC : {initial}</summary>
      {form}
    </details>
  );
}
