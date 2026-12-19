import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { fmtDate, fmtDateTime } from "../lib/format";
import { RichText } from "./Assistant";

interface MarketItem { label: string; group: "indice" | "secteur" | "crypto"; changePct: number | null; symbol?: string; held?: boolean }
interface Idea { key: string; name: string; symbol: string; kind: "stock" | "crypto" | "secteur"; held: boolean; origin: string; points: number; reasons: string[]; check: string }
interface Brief {
  mood: "favorable" | "calme" | "tendu" | "inconnu"; moodText: string; indexAvg: number | null; sectorsUp: number; sectorsDown: number;
  strongSectors: MarketItem[]; weakSectors: MarketItem[]; favor: Idea[]; avoid: Idea[]; rules: string[];
}
interface News { id: string; headline: string; source: string; url: string; datetime: string }
interface Ai { day: string; text: string; provider: string; model: string; costUsd: number | null; generatedAt: string }
interface Resp {
  day: string; generatedAt: string; brief: Brief;
  market: { items: MarketItem[]; fetchedAt: string | null; source: string; error: string | null; hasFinnhubKey: boolean };
  crypto: { fetchedAt: string | null; source: string; error: string | null };
  news: News[]; sources: string[]; coverage: { analysed: number; withPrices: number; pendingPrices: number };
  ai: Ai | null; aiAvailable: { provider: string; ready: boolean; free: boolean };
}

const MOOD: Record<Brief["mood"], { label: string; cls: string }> = {
  favorable: { label: "Marché favorable", cls: "bg-up/15 text-up" },
  calme: { label: "Marché calme", cls: "bg-panel2 text-text" },
  tendu: { label: "Marché tendu", cls: "bg-down/15 text-down" },
  inconnu: { label: "Marché non disponible", cls: "bg-panel2 text-muted" },
};
const PROVIDER: Record<string, string> = { groq: "Groq", ollama: "Ollama", claude: "Claude" };
const ORIGIN: Record<string, string> = { detenu: "Détenu", suivi: "Suivi", pepite: "Pépite", marche: "Marché" };
const pct = (v: number | null) => (v === null ? "–" : `${v > 0 ? "+" : ""}${v.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`);
const tone = (v: number | null) => (v === null || v === 0 ? "text-muted" : v > 0 ? "text-up" : "text-down");

export default function ConseilsPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["daily"], queryFn: () => api<Resp>("/api/daily"), refetchInterval: 10 * 60_000 });
  const gen = useMutation({
    mutationFn: () => api<Ai>("/api/daily/ai", { body: {} }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["daily"] }),
  });

  if (q.isLoading) return <div className="text-muted">Préparation des conseils du jour…</div>;
  if (q.isError) return <div className="card text-down">{(q.error as Error).message}</div>;
  const d = q.data!;
  const b = d.brief;
  const indices = d.market.items.filter((m) => m.group === "indice");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Conseils du jour</h1>
        <p className="max-w-3xl text-sm text-muted">
          Chaque jour, ce que les signaux du marché font ressortir : les pistes à privilégier et celles à éviter, avec les raisons chiffrées de chacune.
          Tout vient des données de l'application (cours, tendances, notes financières, signaux d'alerte, actualités) ; rien n'est inventé.
          Ce sont des pistes à vérifier, pas des ordres d'achat ou de vente.
        </p>
      </div>

      <div className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <span className={`rounded-full px-3 py-1 text-sm font-medium ${MOOD[b.mood].cls}`}>{MOOD[b.mood].label}</span>
            <span className="text-sm text-muted">{fmtDate(d.day)}</span>
          </div>
          <span className="text-xs text-muted">Mis à jour le {fmtDateTime(d.generatedAt)}</span>
        </div>
        <p className="text-sm">{b.moodText}</p>
        {indices.length > 0 && (
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            {indices.map((m) => (
              <span key={m.label}>{m.label} <span className={tone(m.changePct)}>{pct(m.changePct)}</span></span>
            ))}
          </div>
        )}
        {indices.length > 0 && (
          <p className="text-xs text-muted">
            Variation de la dernière séance ({b.sectorsUp} secteur(s) en hausse, {b.sectorsDown} en baisse). Source : {d.market.source}
            {d.market.fetchedAt ? `, ${fmtDateTime(d.market.fetchedAt)}` : ""}.
          </p>
        )}
        {!d.market.hasFinnhubKey && (
          <p className="text-xs text-muted">Ajoute une clé Finnhub gratuite dans <Link className="underline" to="/parametres">Paramètres</Link> pour suivre les indices et secteurs.</p>
        )}
        {d.market.error && <p className="text-xs text-down">Indices : {d.market.error}</p>}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <IdeaList title="Ce que j'étudierais aujourd'hui" tone="up" items={b.favor} empty="Aucun titre ne cumule assez de signaux favorables aujourd'hui. Dans ce cas, ne rien acheter est aussi une option." />
        <IdeaList title="Ce que j'éviterais aujourd'hui" tone="down" items={b.avoid} empty="Aucun signal d'alerte marqué aujourd'hui sur les titres suivis." />
      </div>

      <div className="card">
        <h2 className="font-semibold">Consignes du jour</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          {b.rules.map((r) => <li key={r}>{r}</li>)}
        </ul>
      </div>

      <div className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Le point du jour rédigé par l'IA</h2>
          <button className="btn" disabled={gen.isPending || !d.aiAvailable.ready} onClick={() => gen.mutate()}>
            {gen.isPending ? "Rédaction…" : d.ai ? "Rédiger à nouveau" : "Rédiger le point du jour"}
          </button>
        </div>
        {d.ai ? (
          <>
            <div className="text-sm"><RichText text={d.ai.text} /></div>
            <p className="text-xs text-muted">
              Rédigé par {PROVIDER[d.ai.provider] ?? d.ai.provider} ({d.ai.model}) le {fmtDateTime(d.ai.generatedAt)}, uniquement à partir des données ci-dessus
              {d.ai.costUsd ? `, coût environ ${d.ai.costUsd.toLocaleString("fr-FR", { maximumFractionDigits: 3 })} $` : ""}. L'IA peut se tromper : vérifie les chiffres.
            </p>
          </>
        ) : (
          <p className="text-sm text-muted">
            {d.aiAvailable.ready
              ? d.aiAvailable.free
                ? `Rédigé automatiquement chaque matin à 8 h 30 avec ${PROVIDER[d.aiAvailable.provider]}. Tu peux aussi le demander maintenant.`
                : "Claude est payant (quelques centimes) : le point du jour n'est rédigé que lorsque tu cliques sur le bouton."
              : <>Aucune IA configurée : choisis-en une dans <Link className="underline" to="/assistant">Assistant IA</Link> (Groq est gratuit).</>}
          </p>
        )}
        {gen.isError && <p className="text-sm text-down">{(gen.error as Error).message}</p>}
      </div>

      {d.news.length > 0 && (
        <div className="card">
          <h2 className="font-semibold">Actualités à surveiller</h2>
          <ul className="mt-2 space-y-2 text-sm">
            {d.news.map((n) => (
              <li key={n.id}>
                <a className="hover:underline" href={n.url} target="_blank" rel="noreferrer">{n.headline}</a>
                <span className="text-xs text-muted"> · {n.source}, {fmtDateTime(n.datetime)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card text-xs text-muted space-y-1">
        <p>
          Comment c'est calculé : les titres viennent de ton portefeuille, de ta liste de suivi et des meilleures pépites ({d.coverage.withPrices} titre(s) avec un an de cours
          {d.coverage.pendingPrices > 0 ? `, ${d.coverage.pendingPrices} en cours de téléchargement` : ""}). Un titre ressort « à étudier » s'il cumule tendance haussière,
          repli sur une entreprise bien notée ou bonne note financière, sans signal d'alerte grave. Il ressort « à éviter » en cas de signal d'alerte grave, de tendance
          baissière, de cours proche de son plus bas, de forte volatilité ou de note faible. Détails dans <Link className="underline" to="/opportunites">Opportunités du moment</Link> et{" "}
          <Link className="underline" to="/a-eviter">Investissements à éviter</Link>.
        </p>
        {d.sources.length > 0 && <p>Sources : {d.sources.join(" ; ")}.</p>}
        <p>Informations à caractère général, pas un conseil en investissement personnalisé. Risque de perte en capital.</p>
      </div>
    </div>
  );
}

function IdeaList({ title, tone: t, items, empty }: { title: string; tone: "up" | "down"; items: Idea[]; empty: string }) {
  return (
    <div className="card">
      <h2 className={`font-semibold ${t === "up" ? "text-up" : "text-down"}`}>{title}</h2>
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-muted">{empty}</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {items.map((i) => (
            <li key={i.key} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{i.name}</span>
                {i.kind !== "secteur" && i.symbol !== i.name && <span className="text-xs text-muted">{i.symbol}</span>}
                <span className="rounded bg-panel2 px-1.5 py-0.5 text-[10px] text-muted">{i.held ? "Détenu" : ORIGIN[i.origin] ?? i.origin}</span>
                {i.kind === "crypto" && <span className="rounded bg-panel2 px-1.5 py-0.5 text-[10px] text-muted">Crypto</span>}
              </div>
              <ul className="mt-1 list-disc pl-5 text-sm">
                {i.reasons.map((r) => <li key={r}>{r}</li>)}
              </ul>
              <p className="mt-1 text-xs text-muted">À vérifier : {i.check}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
