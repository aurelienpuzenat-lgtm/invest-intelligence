import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, type AlertConfig, type AlertsResponse } from "../lib/api";
import { fmtDateTime } from "../lib/format";

/** Catégories affichées : chaque règle appartient à une catégorie. */
const CATEGORIES: Array<{ id: string; label: string; rules: string[] }> = [
  { id: "marche", label: "Marché", rules: ["market-move"] },
  { id: "zones", label: "Zones de prix", rules: ["price-zone"] },
  { id: "pepites", label: "Pépites", rules: ["new-pepite"] },
  { id: "ipo", label: "Introductions en Bourse", rules: ["ipo-soon"] },
  { id: "portefeuille", label: "Mon portefeuille", rules: ["portfolio-move", "position-move", "concentration", "daily-summary"] },
  { id: "technique", label: "Technique", rules: ["job-error"] },
];
const catOf = (rule: string) => CATEGORIES.find((c) => c.rules.includes(rule))?.id ?? "technique";

interface MarketItem { symbol: string; label: string; group: "indice" | "secteur" | "crypto"; price: number; currency: string; changePct: number | null; time: string | null; held?: boolean }
interface MarketResponse {
  hasFinnhubKey: boolean;
  quoteSource: string;
  quotes: { items: MarketItem[]; fetchedAt: string | null; stale: boolean; error: string | null };
  crypto: { items: MarketItem[]; fetchedAt: string | null; error: string | null; source: string };
}

const pct = (v: number | null) => (v === null ? "–" : `${v > 0 ? "+" : ""}${v.toLocaleString("fr-FR", { maximumFractionDigits: 2, minimumFractionDigits: 2 })} %`);
const tone = (v: number | null) => (v === null || v === 0 ? "text-muted" : v > 0 ? "text-up" : "text-down");

export default function AlertsPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["alerts"], queryFn: () => api<AlertsResponse>("/api/alerts"), refetchInterval: 5 * 60_000 });
  // L'ouverture de la page marque les alertes comme lues (la pastille du menu disparaît).
  const [lastSeen, setLastSeen] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (q.data && lastSeen === undefined) {
      setLastSeen(q.data.lastSeen);
      void api("/api/alerts/seen", { body: {} }).then(() => qc.invalidateQueries({ queryKey: ["alerts-unread"] }));
    }
  }, [q.data, lastSeen, qc]);

  if (q.isLoading) return <div className="text-muted">Chargement…</div>;
  if (q.isError) return <div className="card text-down">{(q.error as Error).message}</div>;
  const d = q.data!;
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Alertes du marché</h1>
        <p className="max-w-3xl text-sm text-muted">
          Les mouvements importants des marchés, de tes titres et de tes pistes, affichés ici dans l'application (rien n'est envoyé ailleurs). Vérifiés toutes
          les 30 minutes. Ce sont des constats chiffrés avec leur source, jamais des conseils d'achat ou de vente.
        </p>
      </div>
      <MarketNow />
      <Feed events={d.events} lastSeen={lastSeen ?? null} />
      <Rules initial={d.config} />
    </div>
  );
}

function MarketNow() {
  const m = useQuery({ queryKey: ["market"], queryFn: () => api<MarketResponse>("/api/market"), refetchInterval: 10 * 60_000 });
  if (m.isLoading)
    return <div className="card text-sm text-muted">Chargement des indices, secteurs et cryptos (quelques secondes la première fois)…</div>;
  if (m.isError) return <div className="card text-sm text-down">{(m.error as Error).message}</div>;
  const d = m.data!;
  const indices = d.quotes.items.filter((i) => i.group === "indice");
  const sectors = [...d.quotes.items.filter((i) => i.group === "secteur")].sort((a, b) => (b.changePct ?? 0) - (a.changePct ?? 0));
  return (
    <div className="card">
      <h2 className="text-sm font-medium">Le marché maintenant</h2>
      <div className="mt-3 grid gap-6 lg:grid-cols-3">
        <Group title="Grands indices" items={indices} empty={d.hasFinnhubKey ? (d.quotes.error ?? "Aucun cours reçu.") : null} />
        <Group title="Secteurs (États-Unis)" items={sectors} empty={d.hasFinnhubKey ? (d.quotes.error ?? "Aucun cours reçu.") : null} />
        <Group title="Cryptos (24 h)" items={d.crypto.items} empty={d.crypto.error ?? "Aucune donnée."} />
      </div>
      {!d.hasFinnhubKey && (
        <p className="mt-3 text-xs text-warn">
          Indices et secteurs : ajoute la clé gratuite Finnhub dans <Link className="underline" to="/parametres">Paramètres</Link>.
        </p>
      )}
      <p className="mt-3 text-xs text-muted">
        Indices et secteurs : {d.quoteSource}, en dollars et aux horaires de la Bourse de New York (variation de la séance en cours ou de la dernière séance).
        {d.quotes.fetchedAt && ` Relevé du ${fmtDateTime(d.quotes.fetchedAt)}.`}
        {d.quotes.stale && " Données anciennes : la dernière mise à jour a échoué."} Cryptos : {d.crypto.source}
        {d.crypto.fetchedAt && `, relevé du ${fmtDateTime(d.crypto.fetchedAt)}`}.
      </p>
    </div>
  );
}

function Group({ title, items, empty }: { title: string; items: MarketItem[]; empty: string | null }) {
  return (
    <div>
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted">{title}</h3>
      {items.length === 0 ? (
        empty && <p className="mt-2 text-xs text-muted">{empty}</p>
      ) : (
        <ul className="mt-2 space-y-1 text-sm">
          {items.map((i) => (
            <li key={i.symbol} className="flex items-center justify-between gap-2" title={i.group === "crypto" ? undefined : `Mesuré sur l'ETF ${i.symbol}`}>
              <span className="truncate">
                {i.label}
                {i.held && <span className="ml-1 rounded bg-panel2 px-1 text-[10px] text-muted">détenue</span>}
              </span>
              <span className={`shrink-0 tabular-nums font-medium ${tone(i.changePct)}`}>{pct(i.changePct)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Feed({ events, lastSeen }: { events: AlertsResponse["events"]; lastSeen: string | null }) {
  const qc = useQueryClient();
  const [cat, setCat] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const shown = useMemo(() => events.filter((e) => !cat || catOf(e.rule) === cat), [events, cat]);
  const count = (id: string) => events.filter((e) => catOf(e.rule) === id).length;
  const check = async () => {
    setBusy(true);
    setMsg(null);
    try {
      setMsg((await api<{ message: string }>("/api/alerts/check", { body: {} })).message);
      await qc.invalidateQueries({ queryKey: ["alerts"] });
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">Alertes</h2>
        <div className="flex items-center gap-2">
          {msg && <span className="text-xs text-muted">{msg}</span>}
          <button className="btn-ghost text-xs" disabled={busy} onClick={() => void check()}>{busy ? "Vérification…" : "Vérifier maintenant"}</button>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1">
        <Chip active={!cat} onClick={() => setCat("")}>Toutes ({events.length})</Chip>
        {CATEGORIES.map((c) => (
          <Chip key={c.id} active={cat === c.id} onClick={() => setCat(c.id)}>{c.label} ({count(c.id)})</Chip>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="mt-3 text-sm text-muted">Aucune alerte dans cette catégorie pour l'instant.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {shown.map((e) => {
            const isNew = !!lastSeen && e.created_at > lastSeen;
            return (
              <li key={e.id} className="py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {isNew && <span className="mr-2 rounded bg-accent/20 px-1.5 py-0.5 text-[10px] text-accent">nouveau</span>}
                    {e.title}
                  </span>
                  <span className="text-xs text-muted">{CATEGORIES.find((c) => c.id === catOf(e.rule))?.label} · {fmtDateTime(e.created_at)}</span>
                </div>
                <p className="whitespace-pre-line text-sm text-muted">{e.message}</p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className={`rounded-lg border px-2.5 py-1 text-xs ${active ? "border-text bg-panel2" : "border-line text-muted hover:bg-panel2"}`} onClick={onClick}>
      {children}
    </button>
  );
}

type BoolKey = { [K in keyof AlertConfig]: AlertConfig[K] extends boolean ? K : never }[keyof AlertConfig];
type NumKey = "portfolioMovePct" | "positionMovePct" | "indexMovePct" | "sectorMovePct" | "cryptoMovePct";

function Rules({ initial }: { initial: AlertConfig }) {
  const qc = useQueryClient();
  const [c, setC] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => setC(initial), [initial]);
  const set = <K extends keyof AlertConfig>(k: K, v: AlertConfig[K]) => setC((x) => ({ ...x, [k]: v }));
  const check = (k: BoolKey, label: string, hint?: string) => (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" checked={!!c[k]} onChange={(e) => set(k, e.target.checked as never)} />
      <span>{label}{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
    </label>
  );
  const num = (k: NumKey, label: string, min: number, max: number, step: number) => (
    <label className="flex items-center justify-between gap-3 text-sm">
      <span>{label}</span>
      <span className="flex items-center gap-1">
        <input className="input w-20" type="number" min={min} max={max} step={step} value={c[k]} onChange={(e) => set(k, Number(e.target.value))} />
        <span className="text-muted">%</span>
      </span>
    </label>
  );
  const save = async () => {
    setMsg(null);
    try {
      await api("/api/alerts/config", {
        method: "PUT",
        body: {
          enabled: c.enabled, portfolioMovePct: c.portfolioMovePct, positionMovePct: c.positionMovePct, concentration: c.concentration, jobErrors: c.jobErrors,
          dailySummary: c.dailySummary, dailySummaryHour: c.dailySummaryHour, marketMoves: c.marketMoves, indexMovePct: c.indexMovePct,
          sectorMovePct: c.sectorMovePct, cryptoMovePct: c.cryptoMovePct, priceZones: c.priceZones, newPepites: c.newPepites, ipoSoon: c.ipoSoon,
        },
      });
      await qc.invalidateQueries({ queryKey: ["alerts"] });
      setMsg({ ok: true, text: "Réglages enregistrés." });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };

  return (
    <details className="card">
      <summary className="cursor-pointer text-sm font-medium">Réglages des alertes</summary>
      <div className="mt-4 grid gap-6 md:grid-cols-2">
        <div className="space-y-3">
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted">Marché</h3>
          {check("marketMoves", "Fortes variations des indices, secteurs et cryptos")}
          {c.marketMoves && (
            <div className="space-y-2 pl-6">
              {num("indexMovePct", "Indice (sur la séance)", 0.5, 20, 0.5)}
              {num("sectorMovePct", "Secteur (sur la séance)", 0.5, 20, 0.5)}
              {num("cryptoMovePct", "Bitcoin, Ether et cryptos détenues (24 h)", 1, 50, 1)}
            </div>
          )}
          {check("priceZones", "Zones de prix de mes titres", "Plus haut ou plus bas des 3 derniers mois atteint ou proche, passage de la moyenne 200 séances (titres détenus et liste de suivi).")}
          {check("newPepites", "Nouvelles pépites du marché", "Entreprise qui entre dans la liste avec une note d'au moins 60/100.")}
          {check("ipoSoon", "Introductions en Bourse dans les 7 jours")}
        </div>
        <div className="space-y-3">
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted">Mon portefeuille</h3>
          {num("portfolioMovePct", "Variation du portefeuille sur 24 h", 0.5, 50, 0.5)}
          {num("positionMovePct", "Variation d'une position entre deux clôtures", 1, 90, 1)}
          {check("concentration", "Dépassement des seuils de concentration", "Seuils réglés dans Paramètres › Profil. Un rappel par semaine au plus.")}
          {check("dailySummary", "Résumé quotidien")}
          {c.dailySummary && (
            <label className="flex items-center justify-between gap-3 pl-6 text-sm">
              <span>À partir de (heure de Paris)</span>
              <select className="input w-24" value={c.dailySummaryHour} onChange={(e) => set("dailySummaryHour", Number(e.target.value))}>
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{h} h</option>)}
              </select>
            </label>
          )}
          {check("jobErrors", "Erreurs de synchronisation ou de mise à jour des cours")}
          {check("enabled", "Alertes activées (toutes)")}
        </div>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <button className="btn" onClick={() => void save()}>Enregistrer</button>
        {msg && <span className={`text-sm ${msg.ok ? "text-up" : "text-down"}`}>{msg.text}</span>}
      </div>
    </details>
  );
}
