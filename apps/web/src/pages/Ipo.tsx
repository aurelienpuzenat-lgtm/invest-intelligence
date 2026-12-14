import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, type IpoResponse, type IpoRow, type IpoSourceStatus, type IpoTrace, type IpoAnalysis, type IpoAnalysisState } from "../lib/api";
import { fmtDate, fmtDateTime } from "../lib/format";

const STATUS: Record<IpoRow["status"], { label: string; hint: string; cls: string }> = {
  priced: { label: "Prix fixé", hint: "Le prix d'introduction a été fixé : l'opération est confirmée ou déjà réalisée.", cls: "bg-up/15 text-up" },
  expected: { label: "Date annoncée", hint: "Une date est annoncée, mais elle peut encore être décalée ou annulée.", cls: "bg-accent/15 text-accent" },
  filed: { label: "Dossier déposé", hint: "L'entreprise a déposé son dossier auprès du régulateur. La date n'est pas fixée.", cls: "bg-warn/15 text-warn" },
  withdrawn: { label: "Retirée", hint: "L'entreprise a renoncé à son introduction, au moins pour l'instant.", cls: "bg-down/15 text-down" },
  other: { label: "Statut inconnu", hint: "Statut non précisé par la source.", cls: "bg-panel2 text-muted" },
};

const usd = (n: number | null, d = 2) => (n === null ? "–" : `${n.toLocaleString("fr-FR", { maximumFractionDigits: d })} $`);
const big = (n: number | null) => (n === null ? "–" : n >= 1e9 ? `${(n / 1e9).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} Md $` : `${(n / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} M $`);
const priceRange = (r: IpoRow) => (r.priceLow === null ? "Non communiqué" : r.priceLow === r.priceHigh ? usd(r.priceLow) : `${usd(r.priceLow)} à ${usd(r.priceHigh)}`);
/** Montant levé publié, sinon estimé (milieu de fourchette × nombre d'actions), préfixé de « ≈ ». */
const raised = (r: IpoRow) => {
  if (r.totalValue !== null) return big(r.totalValue);
  if (r.priceLow === null || r.priceHigh === null || r.shares === null) return "–";
  return `≈ ${big(((r.priceLow + r.priceHigh) / 2) * r.shares)}`;
};
/** Pour un dossier déposé ou retiré, la date affichée est celle du dépôt ou du retrait, pas une date de cotation. */
const dateLabel = (r: IpoRow) => {
  if (!r.date) return "Non fixée";
  if (r.status === "filed") return `Déposé le ${fmtDate(r.date)}`;
  if (r.status === "withdrawn") return `Retirée le ${fmtDate(r.date)}`;
  return fmtDate(r.date);
};
/** « À venir » : tout ce qui n'a pas encore eu lieu, y compris les dossiers déposés sans date fixée. */
const isUpcoming = (r: IpoRow, t: string) => r.status === "filed" || (r.status !== "withdrawn" && (r.date ?? "9999") >= t);
/** Même clé que le serveur : symbole, sinon nom simplifié. */
const normName = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(incorporated|inc|corp|corporation|ltd|limited|plc|holdings?|group|co|sa|nv|ag)$/g, "");
const keyOf = (r: IpoRow) => (r.symbol ? `s:${r.symbol.toUpperCase()}` : `n:${normName(r.name)}`);
const BAND: Record<IpoAnalysis["result"]["band"], { label: string; cls: string }> = {
  solide: { label: "Dossier solide", cls: "bg-up/15 text-up" },
  mitige: { label: "Dossier mitigé", cls: "bg-warn/15 text-warn" },
  fragile: { label: "Dossier fragile", cls: "bg-down/15 text-down" },
  insuffisant: { label: "Données insuffisantes", cls: "bg-panel2 text-muted" },
};
const money = (n: number | null, cur: string | null) => {
  if (n === null) return "n.d.";
  const c = cur === "USD" || !cur ? "$" : ` ${cur}`;
  return Math.abs(n) >= 1e9 ? `${(n / 1e9).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} Md${c}` : `${(n / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} M${c}`;
};
const critValue = (c: IpoAnalysis["result"]["criteria"][number]) => {
  if (c.value === null) return "n.d.";
  if (c.id === "revenueSize" || c.id === "raise") return money(c.value, "USD");
  if (c.id === "price") return `${c.value.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} $`;
  if (c.id === "exchange") return c.value >= 1 ? "Compartiment principal" : c.value >= 0.7 ? "Nasdaq (compartiment non précisé)" : "Petit compartiment";
  return `${c.value > 0 ? "+" : ""}${c.value.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`;
};
const today = () => new Date().toISOString().slice(0, 10);

export default function IpoPage() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["ipo"],
    queryFn: () => api<IpoResponse>("/api/ipo"),
    refetchInterval: (query) => (query.state.data?.analysis?.running ? 5000 : false),
  });
  const [sortBy, setSortBy] = useState<"date" | "score">("date");
  const byKey = useMemo(() => new Map((q.data?.analysis?.items ?? []).map((a) => [a.key, a])), [q.data]);
  const [tab, setTab] = useState<"upcoming" | "recent">("upcoming");
  const [status, setStatus] = useState<string>("");
  const [exchange, setExchange] = useState<string>("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<IpoRow | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    setBusy(true);
    try {
      qc.setQueryData(["ipo"], await api<IpoResponse>("/api/ipo?force=1"));
    } finally {
      setBusy(false);
    }
  };

  const counts = useMemo(() => {
    const t = today();
    const all = q.data?.rows ?? [];
    return { upcoming: all.filter((r) => isUpcoming(r, t)).length, recent: all.filter((r) => !isUpcoming(r, t)).length };
  }, [q.data]);
  // Rien d'annoncé à venir mais des lignes récentes : on les montre directement plutôt qu'un tableau vide.
  useEffect(() => {
    if (counts.upcoming === 0 && counts.recent > 0) setTab("recent");
  }, [counts.upcoming, counts.recent]);

  const rows = useMemo(() => {
    const all = q.data?.rows ?? [];
    const t = today();
    const s = search.trim().toLowerCase();
    return all
      .filter((r) => (tab === "upcoming" ? isUpcoming(r, t) : !isUpcoming(r, t)))
      .filter((r) => !status || r.status === status)
      .filter((r) => !exchange || r.exchange === exchange)
      .filter((r) => !s || r.name.toLowerCase().includes(s) || (r.symbol ?? "").toLowerCase().includes(s))
      .sort((a, b) => {
        if (sortBy === "score") {
          const sa = byKey.get(keyOf(a))?.result.score ?? -1, sb = byKey.get(keyOf(b))?.result.score ?? -1;
          if (sa !== sb) return sb - sa;
        }
        if (tab === "recent") return (b.date ?? "").localeCompare(a.date ?? "");
        // Dates annoncées d'abord (la plus proche en premier), puis les dossiers déposés (le plus récent en premier).
        const fa = a.status === "filed", fb = b.status === "filed";
        if (fa !== fb) return fa ? 1 : -1;
        return fa ? (b.date ?? "").localeCompare(a.date ?? "") : (a.date ?? "9999").localeCompare(b.date ?? "9999");
      });
  }, [q.data, tab, status, exchange, search, sortBy, byKey]);
  const exchanges = useMemo(() => [...new Set((q.data?.rows ?? []).map((r) => r.exchange).filter(Boolean) as string[])].sort(), [q.data]);

  if (q.isLoading) return <div className="text-muted">Chargement du calendrier…</div>;
  if (q.isError) return <div className="card text-down">{(q.error as Error).message}</div>;
  const d = q.data!;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Futures introductions en Bourse</h1>
          <p className="max-w-3xl text-sm text-muted">
            Les entreprises qui s'apprêtent à entrer en Bourse, avec leur statut, la date et la fourchette de prix annoncées.
            Une introduction est souvent très volatile les premiers jours, et les particuliers n'y ont pas toujours accès au prix d'introduction.
          </p>
        </div>
        <button className="btn-ghost" disabled={busy} onClick={refresh}>{busy ? "Actualisation…" : "Actualiser"}</button>
      </div>

      <SourcesStatus sources={d.sources ?? []} total={d.rows.length} hasKey={d.hasKey} hasSec={d.hasSecContact ?? true} accountEmail={d.accountEmail ?? null} onSaved={refresh} />

      {d.analysis && d.rows.length > 0 && <TopCard state={d.analysis} rows={d.rows} hasSec={d.hasSecContact ?? false} onPick={setSelected} />}

      {d.rows.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-line p-0.5">
              {(["upcoming", "recent"] as const).map((t) => (
                <button key={t} className={`rounded-md px-3 py-1.5 text-sm ${tab === t ? "bg-panel2 text-text" : "text-muted"}`} onClick={() => setTab(t)}>
                  {t === "upcoming" ? `À venir et dossiers déposés (${counts.upcoming})` : `Déjà réalisées ou retirées (${counts.recent})`}
                </button>
              ))}
            </div>
            <input className="input max-w-xs" placeholder="Rechercher une entreprise" value={search} onChange={(e) => setSearch(e.target.value)} />
            <select className="input max-w-[12rem]" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Tous les statuts</option>
              {Object.entries(STATUS).filter(([k]) => k !== "other").map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
            <select className="input max-w-[12rem]" value={exchange} onChange={(e) => setExchange(e.target.value)}>
              <option value="">Toutes les places</option>
              {exchanges.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <select className="input max-w-[14rem]" value={sortBy} onChange={(e) => setSortBy(e.target.value as "date" | "score")}>
              <option value="date">Trier par date</option>
              <option value="score">Trier par note du dossier</option>
            </select>
          </div>

          <div className="card overflow-x-auto">
            <table className="data">
              <thead>
                <tr><th>Date</th><th>Entreprise</th><th>Place</th><th>Statut</th><th className="text-right">Prix annoncé</th><th className="text-right">Montant levé</th><th className="text-right">Note du dossier</th></tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={`${r.name}-${r.date}-${i}`} className="cursor-pointer hover:bg-panel2" onClick={() => setSelected(r)}>
                    <td className="whitespace-nowrap">{dateLabel(r)}</td>
                    <td><span className="font-medium">{r.name}</span>{r.symbol && <span className="text-muted"> {r.symbol}</span>}</td>
                    <td className="text-muted">{r.exchange ?? "–"}</td>
                    <td><span className={`rounded px-1.5 py-0.5 text-xs ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span></td>
                    <td className="whitespace-nowrap text-right tabular-nums">{priceRange(r)}</td>
                    <td className="whitespace-nowrap text-right tabular-nums">{raised(r)}</td>
                    <td className="whitespace-nowrap text-right"><ScoreChip a={byKey.get(keyOf(r))} running={!!d.analysis?.running} /></td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr><td colSpan={7} className="py-6 text-center text-muted">
                    {tab === "upcoming" && counts.recent > 0 && !status && !exchange && !search
                      ? `Aucune introduction à venir ni dossier en attente selon les sources. ${counts.recent} ligne${counts.recent > 1 ? "s" : ""} dans l'onglet « Déjà réalisées ou retirées ».`
                      : "Aucune introduction dans cette sélection."}
                  </td></tr>
                )}
              </tbody>
            </table>
            <p className={`mt-2 text-xs ${d.stale ? "text-warn" : "text-muted"}`}>
              Source : {d.source}, période du {fmtDate(d.from)} au {fmtDate(d.to)}, données du {fmtDateTime(d.fetchedAt)}.
              {d.stale && d.error ? ` Actualisation impossible (${d.error}), dernières données connues affichées.` : ""}
              {d.error && !d.stale ? ` Problème signalé : ${d.error}.` : ""}
              {" "}Couverture surtout américaine (Nasdaq, NYSE) : les introductions européennes peuvent manquer. Montants en dollars ; « ≈ » = estimation (milieu de fourchette × nombre d'actions).
            </p>
          </div>
        </>
      )}

      <TraceBox trace={d.trace ?? []} />

      {selected && <IpoPanel r={selected} a={byKey.get(keyOf(selected)) ?? null} analysisSource={d.analysis?.source ?? null} analysisAt={d.analysis?.fetchedAt ?? null} source={d.source} fetchedAt={d.fetchedAt} onClose={() => setSelected(null)} />}
    </div>
  );
}

function IpoPanel({ r, a, analysisSource, analysisAt, source, fetchedAt, onClose }: { r: IpoRow; a: IpoAnalysis | null; analysisSource: string | null; analysisAt: string | null; source: string; fetchedAt: string | null; onClose: () => void }) {
  const st = STATUS[r.status];
  const edgar = `https://www.sec.gov/cgi-bin/browse-edgar?company=${encodeURIComponent(r.name)}&type=S-1&dateb=&owner=include&count=40`;
  const mid = r.priceLow !== null && r.priceHigh !== null ? (r.priceLow + r.priceHigh) / 2 : null;
  const valueEstimate = r.totalValue ?? (mid !== null && r.shares !== null ? mid * r.shares : null);
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/50" onClick={onClose}>
      <div className="h-full w-full max-w-md overflow-y-auto border-l border-line bg-panel p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-semibold">{r.name}</h2>
            <div className="text-xs text-muted">{r.symbol ? `Symbole prévu : ${r.symbol}` : "Symbole non communiqué"}{r.exchange ? ` · ${r.exchange}` : ""}</div>
          </div>
          <button className="text-muted" onClick={onClose} aria-label="Fermer">✕</button>
        </div>
        <div className="mt-4 rounded-lg border border-line p-3">
          <span className={`rounded px-1.5 py-0.5 text-xs ${st.cls}`}>{st.label}</span>
          <p className="mt-2 text-sm text-muted">{st.hint}</p>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
          <div><dt className="text-xs text-muted">Date</dt><dd>{dateLabel(r)}</dd></div>
          <div><dt className="text-xs text-muted">Prix annoncé</dt><dd>{priceRange(r)}</dd></div>
          <div><dt className="text-xs text-muted">Nombre d'actions proposées</dt><dd>{r.shares?.toLocaleString("fr-FR") ?? "–"}</dd></div>
          <div>
            <dt className="text-xs text-muted">Montant levé</dt>
            <dd>{big(valueEstimate)}</dd>
            {r.totalValue === null && valueEstimate !== null && <dd className="text-xs text-muted">estimé : milieu de fourchette × nombre d'actions</dd>}
          </div>
        </dl>
        {a ? <AnalysisBlock a={a} source={analysisSource} at={analysisAt} /> : <p className="mt-4 text-xs text-muted">Analyse du dossier pas encore disponible pour cette société.</p>}
        <div className="mt-4 rounded-lg border border-warn/40 p-3 text-sm text-muted">
          <div className="text-xs font-medium text-warn">À savoir</div>
          <ul className="mt-1 list-disc space-y-1 pl-4">
            <li>Les dates et prix d'introduction changent souvent jusqu'au dernier moment.</li>
            <li>Chez les courtiers grand public, l'action n'est en général achetable qu'après sa première cotation, au prix du marché.</li>
            <li>Pour les sociétés américaines, le prospectus officiel (formulaire S-1 ou F-1) détaille l'activité, les comptes et les risques.</li>
          </ul>
        </div>
        <p className="mt-4 text-xs text-muted">
          Source : {r.source ?? source}, données du {fmtDateTime(fetchedAt)}.{" "}
          <a className="underline" href={edgar} target="_blank" rel="noreferrer noopener">Chercher le prospectus sur le site de la SEC</a>
        </p>
      </div>
    </div>
  );
}

function SourcesStatus({ sources, total, hasKey, hasSec, accountEmail, onSaved }: { sources: IpoSourceStatus[]; total: number; hasKey: boolean; hasSec: boolean; accountEmail: string | null; onSaved: () => Promise<void> }) {
  const [secMsg, setSecMsg] = useState<string | null>(null);
  const useEmail = async () => {
    if (!accountEmail) return;
    try {
      await api("/api/pepites/contact", { method: "PUT", body: { contact: accountEmail } });
      setSecMsg("Adresse enregistrée. Interrogation de la SEC…");
      await onSaved();
      setSecMsg(null);
    } catch (e) {
      setSecMsg((e as Error).message);
    }
  };
  const allFailed = total === 0 && sources.some((s) => s.error);
  return (
    <div className={`card text-sm ${total === 0 ? "border-warn/40" : ""}`}>
      <div className="font-medium">{total === 0 ? (allFailed ? "Calendrier indisponible pour le moment" : "Aucune introduction trouvée par les sources") : `${total} introduction${total > 1 ? "s" : ""} trouvée${total > 1 ? "s" : ""}`}</div>
      <ul className="mt-2 space-y-1 text-xs text-muted">
        {sources.map((s) => (
          <li key={s.name}>
            <span className={s.error && s.count === 0 ? "text-down" : s.used ? "text-up" : ""}>{s.error && s.count === 0 ? "✕" : s.used ? "✓" : "–"}</span>{" "}
            <span className="text-text">{s.name}</span>
            {s.used && !s.error && ` : ${s.count} ligne${s.count > 1 ? "s" : ""}, données du ${fmtDateTime(s.fetchedAt)}`}
            {s.error && ` : ${s.stale ? "actualisation impossible, anciennes données gardées" : "échec"} (${s.error})`}
            {s.note && <span> · {s.note}</span>}
          </li>
        ))}
      </ul>
      {!hasKey && (
        <p className="mt-2 text-xs text-muted">
          Facultatif : une clé Finnhub gratuite ajoute une deuxième source. Ajoute-la dans <Link className="underline" to="/parametres">Paramètres › Fournisseurs de données</Link>.
        </p>
      )}
      {!hasSec && (
        <p className="mt-2 text-xs text-muted">
          La SEC (source officielle) demande une adresse e-mail de contact dans chaque requête. Elle n'est envoyée qu'à la SEC.
          {accountEmail ? (
            <button className="btn ml-2" onClick={() => void useEmail()}>Utiliser mon e-mail de connexion ({accountEmail})</button>
          ) : (
            <> Renseigne-la en haut de la page <Link className="underline" to="/pepites">Pépites du marché</Link>.</>
          )}
          {secMsg && <span className="ml-2">{secMsg}</span>}
        </p>
      )}
      {allFailed && <p className="mt-2 text-xs text-muted">Réessaie avec « Actualiser » dans quelques minutes. Aucune donnée n'est inventée en attendant.</p>}
    </div>
  );
}

function TraceBox({ trace }: { trace: IpoTrace[] }) {
  const [copied, setCopied] = useState(false);
  if (!trace.length) return null;
  const text = trace.map((t) => `${t.at} ${t.ok ? "OK" : "ÉCHEC"} ${t.provider} ${t.ms} ms\n${t.url}\n${t.detail}`).join("\n\n");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <details className="card text-xs text-muted">
      <summary className="cursor-pointer">Détails techniques du dernier appel ({trace.length} requêtes), utiles si le calendrier reste vide</summary>
      <p className="mt-2">Ce journal ne contient ni clé API ni adresse e-mail. Tu peux le copier et me l'envoyer.</p>
      <button className="btn-ghost mt-2" onClick={copy}>{copied ? "Copié ✓" : "Copier le journal"}</button>
      <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-all rounded border border-line p-2">{text}</pre>
    </details>
  );
}

function ScoreChip({ a, running }: { a: IpoAnalysis | undefined; running: boolean }) {
  if (!a) return <span className="text-xs text-muted">{running ? "en cours…" : "–"}</span>;
  const b = BAND[a.result.band];
  return <span className={`rounded px-1.5 py-0.5 text-xs ${b.cls}`}>{a.result.score === null ? "n.d." : `${a.result.score}/100`}</span>;
}

function TopCard({ state, rows, hasSec, onPick }: { state: IpoAnalysisState; rows: IpoRow[]; hasSec: boolean; onPick: (r: IpoRow) => void }) {
  const t = today();
  const items = new Map(state.items.map((a) => [a.key, a]));
  const top = rows
    .filter((r) => isUpcoming(r, t))
    .map((r) => ({ r, a: items.get(keyOf(r)) }))
    .filter((x): x is { r: IpoRow; a: IpoAnalysis } => !!x.a && x.a.result.score !== null)
    .sort((x, y) => y.a.result.score! - x.a.result.score!)
    .slice(0, 5);
  const run = state.lastRun;
  return (
    <div className="card space-y-3">
      <div>
        <h2 className="font-semibold">Les dossiers les mieux notés</h2>
        <p className="text-xs text-muted">
          Note sur 100 calculée sur des faits publiés : croissance, rentabilité et solidité d'après les comptes déposés à la SEC avec le prospectus,
          puis taille de l'opération, prix et compartiment de cotation. Elle sert à choisir quels prospectus lire en premier.
          Ce n'est pas une recommandation d'achat et elle ne prédit pas l'évolution du cours.
        </p>
      </div>
      {!hasSec ? (
        <p className="text-sm text-muted">L'analyse utilise la SEC : active-la avec le bouton « Utiliser mon e-mail de connexion » ci-dessus.</p>
      ) : top.length === 0 ? (
        <p className="text-sm text-muted">
          {state.running ? "Analyse en cours (environ 1 à 3 minutes)…" : "Aucun dossier à venir n'a encore de comptes publiés en données structurées à la SEC. Cela arrive souvent tant que la fourchette de prix n'est pas annoncée."}
        </p>
      ) : (
        <ol className="space-y-2">
          {top.map(({ r, a }, i) => (
            <li key={a.key} className="flex cursor-pointer flex-wrap items-center gap-2 rounded-lg border border-line p-2 hover:bg-panel2" onClick={() => onPick(r)}>
              <span className="w-5 text-muted">{i + 1}.</span>
              <span className={`rounded px-1.5 py-0.5 text-xs ${BAND[a.result.band].cls}`}>{a.result.score}/100</span>
              <span className="font-medium">{r.name}</span>
              {r.symbol && <span className="text-muted">{r.symbol}</span>}
              <span className="text-xs text-muted">
                {a.accounts?.revenue != null && `CA ${money(a.accounts.revenue, a.accounts.currency)}`}
                {a.result.criteria.find((c) => c.id === "growth")?.value != null && ` · croissance ${critValue(a.result.criteria.find((c) => c.id === "growth")!)}`}
                {a.accounts?.netIncome != null && (a.accounts.netIncome >= 0 ? " · bénéficiaire" : " · en perte")}
                {r.date && ` · ${dateLabel(r)}`}
              </span>
            </li>
          ))}
        </ol>
      )}
      <p className="text-xs text-muted">
        {state.running ? "Analyse en cours… " : ""}
        {run && !state.running && (run.status === "error" ? <span className="text-down">Dernière analyse en échec ({fmtDateTime(run.startedAt)}) : {run.message} </span> : `Dernière analyse : ${fmtDateTime(run.finishedAt ?? run.startedAt)}, ${run.message ?? ""}. `)}
        Source : {state.source}. Mise à jour automatique une fois par jour et à chaque « Actualiser ».
      </p>
    </div>
  );
}

function AnalysisBlock({ a, source, at }: { a: IpoAnalysis; source: string | null; at: string | null }) {
  const b = BAND[a.result.band];
  const ac = a.accounts;
  return (
    <div className="mt-4 space-y-3 rounded-lg border border-line p-3 text-sm">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium">Analyse du dossier</span>
        <span className={`rounded px-1.5 py-0.5 text-xs ${b.cls}`}>{a.result.score === null ? b.label : `${a.result.score}/100 · ${b.label}`}</span>
      </div>
      {ac && (
        <p className="text-xs text-muted">
          Exercice clos le {ac.fiscalEnd ? fmtDate(ac.fiscalEnd) : "n.d."} : chiffre d'affaires {money(ac.revenue, ac.currency)}
          {ac.revenuePrev !== null && ` (année précédente ${money(ac.revenuePrev, ac.currency)})`}, résultat net {money(ac.netIncome, ac.currency)},
          trésorerie {money(ac.cash, ac.currency)}.
        </p>
      )}
      {a.result.strengths.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4 text-xs text-up">{a.result.strengths.map((w) => <li key={w}>{w}</li>)}</ul>
      )}
      {a.result.warnings.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4 text-xs text-warn">{a.result.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
      )}
      <details className="text-xs">
        <summary className="cursor-pointer text-muted">Détail des critères ({Math.round(a.result.coverage * 100)} % des critères disponibles)</summary>
        <table className="mt-2 w-full text-xs [&_td]:border-t [&_td]:border-line [&_td]:py-1.5 [&_td]:pr-2 [&_td]:align-top">
          <tbody>
            {a.result.criteria.map((c) => (
              <tr key={c.id} title={c.rule}>
                <td>{c.label}<div className="text-muted">{c.rule}</div></td>
                <td className="whitespace-nowrap text-right tabular-nums">{critValue(c)}</td>
                <td className="whitespace-nowrap text-right tabular-nums">{c.score === null ? "–" : `${(c.score * c.weight).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} / ${c.weight}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      {a.sinceIpo && (
        <p className="text-xs text-muted">
          Depuis l'introduction (information, non notée) : prix d'introduction {a.sinceIpo.ipoPrice.toLocaleString("fr-FR")} $, dernière clôture {a.sinceIpo.lastClose.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} $ le {fmtDate(a.sinceIpo.lastDay)},
          soit {a.sinceIpo.changePct > 0 ? "+" : ""}{a.sinceIpo.changePct.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %. Source : {a.sinceIpo.source}. Les performances passées ne préjugent pas des performances futures.
        </p>
      )}
      {a.note && <p className="text-xs text-muted">{a.note}</p>}
      <p className="text-xs text-muted">
        Source : {source ?? "SEC EDGAR"}{at ? `, analyse du ${fmtDateTime(at)}` : ""}.{" "}
        {a.filingsUrl && <a className="underline" href={a.filingsUrl} target="_blank" rel="noreferrer noopener">Voir tous les documents déposés par la société</a>}
      </p>
      <p className="text-xs text-muted">Note informative, pas un conseil en investissement. Une introduction en Bourse peut perdre une grande partie de sa valeur.</p>
    </div>
  );
}
