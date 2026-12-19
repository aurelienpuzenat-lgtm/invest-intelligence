import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";

type Provider = "groq" | "ollama" | "claude";

interface AssistantConfig {
  provider: Provider;
  groqModel: string;
  ollamaModel: string;
  ollamaUrl: string;
  claudeModel: string;
  share: Record<Provider, boolean>;
  includeAmounts: boolean;
}
interface ConfigResponse {
  config: AssistantConfig;
  groqModels: string[];
  claudeModels: Record<string, { label: string; input: number; output: number }>;
  keys: { groq: boolean; anthropic: boolean };
}
interface ChatResult { text: string; provider: Provider; model: string; sharedPortfolio: boolean; costUsd: number | null; notice: string | null }
interface Msg { role: "user" | "assistant"; content: string; meta?: Omit<ChatResult, "text">; at: string; error?: boolean }

const STORAGE = "ii-assistant-history";
const PROVIDER_INFO: Record<Provider, { name: string; tag: string; text: string }> = {
  groq: { name: "Groq", tag: "gratuit", text: "Modèles ouverts hébergés par Groq (États-Unis). Gratuit avec une clé, dans la limite d'un quota quotidien." },
  ollama: { name: "Ollama", tag: "gratuit · privé", text: "Modèle installé sur ton Mac : rien ne quitte ton ordinateur. Plus lent et moins précis qu'un modèle en ligne." },
  claude: { name: "Claude", tag: "payant", text: "Modèles d'Anthropic, les plus fiables ici. Payé à l'usage avec un crédit prépayé sur console.anthropic.com." },
};
const SUGGESTIONS = [
  "Fais-moi un point sur chacun de mes comptes.",
  "Combien de liquidités ai-je, et sur quel compte ?",
  "Mon portefeuille est-il bien diversifié ?",
  "Quels sont les principaux risques de mon portefeuille ?",
  "Explique-moi simplement la note sur 100 de mes actions.",
  "Qu'est-ce qu'un ETF et pourquoi est-ce souvent conseillé aux débutants ?",
  "Que signifient les signaux d'alerte affichés dans « Investissements à éviter » ?",
];

const fmtCost = (usd: number | null | undefined) =>
  usd === null || usd === undefined ? null : usd === 0 ? "gratuit" : usd < 0.01 ? `≈ ${(usd * 100).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} centime de dollar` : `≈ ${usd.toLocaleString("fr-FR", { style: "currency", currency: "USD", maximumFractionDigits: 3 })}`;

export default function AssistantPage() {
  const cfgQ = useQuery({ queryKey: ["assistant-config"], queryFn: () => api<ConfigResponse>("/api/assistant/config") });
  const [msgs, setMsgs] = useState<Msg[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE) ?? "[]") as Msg[];
    } catch {
      return [];
    }
  });
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    localStorage.setItem(STORAGE, JSON.stringify(msgs.slice(-60)));
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [msgs]);

  const send = async (text: string) => {
    const q = text.trim();
    if (!q || busy) return;
    const next: Msg[] = [...msgs, { role: "user", content: q, at: new Date().toISOString() }];
    setMsgs(next);
    setInput("");
    setBusy(true);
    // On n'envoie que les derniers échanges valides, en commençant par une question.
    let history = next.filter((m) => !m.error).slice(-12).map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
    while (history.length && history[0]!.role !== "user") history = history.slice(1);
    try {
      const r = await api<ChatResult>("/api/assistant/chat", { body: { messages: history } });
      const { text: answer, ...meta } = r;
      setMsgs((m) => [...m, { role: "assistant", content: answer || "(réponse vide)", meta, at: new Date().toISOString() }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: "assistant", content: (e as Error).message, at: new Date().toISOString(), error: true }]);
    } finally {
      setBusy(false);
    }
  };

  if (cfgQ.isLoading) return <div className="text-muted">Chargement…</div>;
  if (cfgQ.isError) return <div className="card text-down">{(cfgQ.error as Error).message}</div>;
  const d = cfgQ.data!;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Assistant IA</h1>
        <p className="max-w-3xl text-sm text-muted">
          Pose tes questions sur ton portefeuille ou sur l'investissement en général. L'assistant explique et informe ; il ne te dira pas quoi acheter ou
          vendre. Une IA peut se tromper : vérifie toujours les chiffres importants dans les autres rubriques ou à la source.
        </p>
      </div>

      <Settings data={d} />

      <div className="card flex flex-col">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium">Conversation</h2>
          {msgs.length > 0 && (
            <button className="btn-ghost text-xs" onClick={() => setMsgs([])}>Effacer la conversation</button>
          )}
        </div>

        {!d.config.share[d.config.provider] && <ShareBanner data={d} />}
        <div className="mt-3 space-y-3">
          {msgs.length === 0 && (
            <div>
              <p className="text-sm text-muted">Exemples de questions :</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {SUGGESTIONS.map((s) => (
                  <button key={s} className="rounded-lg border border-line px-3 py-1.5 text-left text-xs hover:bg-panel2" onClick={() => void send(s)} disabled={busy}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {msgs.map((m, i) => (
            <div key={i} className={m.role === "user" ? "flex justify-end" : ""}>
              <div className={`max-w-3xl rounded-xl px-4 py-3 text-sm ${m.role === "user" ? "bg-panel2" : m.error ? "border border-down/40 text-down" : "border border-line"}`}>
                {m.role === "assistant" && !m.error ? <RichText text={m.content} /> : <div className="whitespace-pre-wrap">{m.content}</div>}
                {m.meta && (
                  <div className="mt-2 border-t border-line pt-2 text-[11px] text-muted">
                    {PROVIDER_INFO[m.meta.provider].name} · {m.meta.model} · {new Date(m.at).toLocaleString("fr-FR")}
                    {" · "}
                    {m.meta.sharedPortfolio ? "avec le résumé de ton portefeuille" : "sans ton portefeuille"}
                    {fmtCost(m.meta.costUsd) && ` · coût ${fmtCost(m.meta.costUsd)}`}
                    {m.meta.notice && <div>{m.meta.notice}</div>}
                    <div>Information générale, pas un conseil en investissement. Aucun rendement n'est garanti.</div>
                  </div>
                )}
              </div>
            </div>
          ))}
          {busy && <div className="text-sm text-muted">L'assistant réfléchit…{d.config.provider === "ollama" && " (un modèle local peut prendre une minute)"}</div>}
          <div ref={endRef} />
        </div>

        <form
          className="mt-4 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
        >
          <textarea
            className="input min-h-[2.75rem] flex-1 resize-y"
            rows={2}
            maxLength={4000}
            placeholder="Écris ta question…"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send(input);
              }
            }}
          />
          <button className="btn self-end" disabled={busy || !input.trim()}>Envoyer</button>
        </form>
        <p className="mt-2 text-[11px] text-muted">La conversation est gardée seulement dans ce navigateur. Entrée pour envoyer, Maj + Entrée pour aller à la ligne.</p>
      </div>
    </div>
  );
}

function ShareBanner({ data }: { data: ConfigResponse }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const p = data.config.provider;
  const allow = async () => {
    setBusy(true);
    try {
      await api("/api/assistant/config", { method: "PUT", body: { ...data.config, share: { ...data.config.share, [p]: true } } });
      await qc.invalidateQueries({ queryKey: ["assistant-config"] });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm">
      <span>
        L'assistant ne voit pas encore tes comptes ni ton portefeuille : il ne peut répondre qu'aux questions générales.
        <span className="block text-xs text-muted">
          En autorisant, {PROVIDER_INFO[p].name} reçoit un résumé (comptes, positions, liquidités, performances, alertes, opportunités), en pourcentages
          seulement sauf si tu actives les montants. Ton choix est mémorisé.
        </span>
      </span>
      <button className="btn" disabled={busy} onClick={() => void allow()}>Autoriser pour {PROVIDER_INFO[p].name}</button>
    </div>
  );
}

function Settings({ data }: { data: ConfigResponse }) {
  const qc = useQueryClient();
  const [cfg, setCfg] = useState<AssistantConfig>(data.config);
  // Réglage modifié ailleurs (bandeau de la conversation) : on se resynchronise.
  useEffect(() => setCfg(data.config), [data.config]);
  const [saved, setSaved] = useState<string | null>(null);
  const ollama = useQuery({
    queryKey: ["ollama-models", data.config.ollamaUrl],
    queryFn: () => api<{ ok: boolean; models: string[]; error?: string }>("/api/assistant/ollama-models"),
    enabled: cfg.provider === "ollama",
    retry: false,
  });

  const update = async (patch: Partial<AssistantConfig>) => {
    const next = { ...cfg, ...patch, share: { ...cfg.share, ...(patch.share ?? {}) } };
    setCfg(next);
    setSaved(null);
    try {
      await api("/api/assistant/config", { method: "PUT", body: next });
      await qc.invalidateQueries({ queryKey: ["assistant-config"] });
      setSaved("Réglage enregistré.");
    } catch (e) {
      setSaved((e as Error).message);
    }
  };

  const p = cfg.provider;
  const missingKey = (p === "groq" && !data.keys.groq) || (p === "claude" && !data.keys.anthropic);
  const price = data.claudeModels[cfg.claudeModel];

  return (
    <div id="reglages" className="card space-y-4">
      <div>
        <h2 className="text-base font-semibold">Réglages de l'assistant</h2>
        <p className="text-xs text-muted">Choix de l'IA, modèle et confidentialité. Chaque changement est enregistré tout de suite.</p>
      </div>
      <div>
        <h3 className="text-sm font-medium">Quelle IA utiliser ?</h3>
        <div className="mt-2 grid gap-2 md:grid-cols-3">
          {(Object.keys(PROVIDER_INFO) as Provider[]).map((id) => (
            <button
              key={id}
              onClick={() => void update({ provider: id })}
              className={`rounded-xl border px-3 py-2 text-left ${p === id ? "border-text bg-panel2" : "border-line hover:bg-panel2"}`}
            >
              <div className="text-sm font-medium">
                {PROVIDER_INFO[id].name} <span className="ml-1 rounded bg-bg px-1.5 py-0.5 text-[10px] text-muted">{PROVIDER_INFO[id].tag}</span>
              </div>
              <div className="mt-1 text-xs text-muted">{PROVIDER_INFO[id].text}</div>
            </button>
          ))}
        </div>
      </div>

      {missingKey && (
        <div className="rounded-lg border border-line bg-bg p-3 text-sm">
          {p === "groq" ? (
            <>
              Il manque la clé Groq (gratuite). Crée-la sur{" "}
              <a className="underline" href="https://console.groq.com/keys" target="_blank" rel="noreferrer">console.groq.com/keys</a> (connexion avec Google
              possible, sans carte bancaire), puis colle-la dans <Link className="underline" to="/parametres">Paramètres</Link>.
            </>
          ) : (
            <>
              Il manque la clé Claude (payante). Sur{" "}
              <a className="underline" href="https://console.anthropic.com" target="_blank" rel="noreferrer">console.anthropic.com</a>, crée un compte, ajoute
              du crédit dans « Billing » (5 $ minimum), puis crée une clé dans « API Keys » et colle-la dans{" "}
              <Link className="underline" to="/parametres">Paramètres</Link>. Ce compte est distinct de ton abonnement claude.ai.
            </>
          )}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <h3 className="text-sm font-medium">Modèle</h3>
          {p === "groq" && (
            <select className="input mt-1" value={cfg.groqModel} onChange={(e) => void update({ groqModel: e.target.value })}>
              {data.groqModels.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          )}
          {p === "claude" && (
            <>
              <select className="input mt-1" value={cfg.claudeModel} onChange={(e) => void update({ claudeModel: e.target.value })}>
                {Object.entries(data.claudeModels).map(([id, m]) => <option key={id} value={id}>{m.label}</option>)}
              </select>
              {price && (
                <p className="mt-1 text-xs text-muted">
                  Tarif public : {price.input} $ par million de jetons envoyés et {price.output} $ par million reçus (un jeton ≈ ¾ de mot). Le coût réel de chaque réponse
                  s'affiche sous celle-ci.
                </p>
              )}
            </>
          )}
          {p === "ollama" && (
            <>
              <div className="mt-1 flex gap-2">
                <input className="input" defaultValue={cfg.ollamaModel} onBlur={(e) => e.target.value.trim() && e.target.value !== cfg.ollamaModel && void update({ ollamaModel: e.target.value.trim() })} />
              </div>
              <p className="mt-1 text-xs text-muted">
                {ollama.isLoading
                  ? "Recherche d'Ollama…"
                  : ollama.data?.ok
                    ? ollama.data.models.length
                      ? `Ollama détecté. Modèles installés : ${ollama.data.models.join(", ")}.`
                      : "Ollama détecté, mais aucun modèle installé."
                    : "Ollama n'est pas détecté sur ton Mac."}
              </p>
              <details className="mt-1 text-xs text-muted" open={ollama.data ? !ollama.data.ok || ollama.data.models.length === 0 : false}>
                <summary className="cursor-pointer">Installer Ollama (gratuit)</summary>
                <ol className="mt-1 list-decimal space-y-1 pl-5">
                  <li>Télécharge Ollama sur <a className="underline" href="https://ollama.com/download" target="_blank" rel="noreferrer">ollama.com/download</a> et ouvre-le.</li>
                  <li>Dans le Terminal, tape <code>ollama pull llama3.1:8b</code> (environ 5 Go à télécharger).</li>
                  <li>Reviens ici : le modèle doit apparaître ci-dessus. Il faut environ 8 Go de mémoire vive libre.</li>
                </ol>
              </details>
            </>
          )}
        </div>

        <div className="space-y-2">
          <h3 className="text-sm font-medium">Confidentialité : ce que l'IA reçoit</h3>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={cfg.share[p]} onChange={(e) => void update({ share: { [p]: e.target.checked } as Record<Provider, boolean> })} />
            <span>
              Envoyer à {PROVIDER_INFO[p].name} un résumé de mes comptes et de mon portefeuille
              <span className="block text-xs text-muted">
                {p === "ollama"
                  ? "Reste sur ton ordinateur."
                  : "Comptes Trading 212 et Bitpanda, positions, liquidités, performances, notes, alertes et opportunités. Sans cette case, l'assistant ne répond qu'aux questions générales. Choix mémorisé."}
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={cfg.includeAmounts} onChange={(e) => void update({ includeAmounts: e.target.checked })} />
            <span>
              Inclure les montants en euros
              <span className="block text-xs text-muted">Désactivé par défaut : seuls les pourcentages sont envoyés. Les noms de comptes et identifiants ne sont jamais envoyés.</span>
            </span>
          </label>
        </div>
      </div>
      {saved && <p className="text-xs text-muted">{saved}</p>}
    </div>
  );
}

/** Mise en forme simple des réponses (gras, titres, listes), sans HTML injecté. */
export function RichText({ text }: { text: string }) {
  const inline = (s: string): ReactNode[] =>
    s.split(/(\*\*[^*]+\*\*)/g).map((part, i) => (part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>));
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={`l${blocks.length}`} className="list-disc space-y-0.5 pl-5">{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>);
    list = [];
  };
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (bullet) {
      list.push(bullet[1]!);
      continue;
    }
    flush();
    if (!line.trim()) continue;
    const h = line.match(/^#{1,6}\s+(.*)$/);
    blocks.push(h ? <div key={blocks.length} className="font-medium">{inline(h[1]!)}</div> : <p key={blocks.length}>{inline(line)}</p>);
  }
  flush();
  return <div className="space-y-2">{blocks}</div>;
}
