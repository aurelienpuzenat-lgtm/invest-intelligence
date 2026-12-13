import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, type AlertConfig, type AlertsResponse } from "../lib/api";
import { fmtDateTime } from "../lib/format";

const RULE_LABELS: Record<string, string> = {
  "portfolio-move": "Portefeuille",
  "position-move": "Position",
  concentration: "Concentration",
  "daily-summary": "Résumé",
  "job-error": "Erreur technique",
};

export default function AlertsPage() {
  const q = useQuery({ queryKey: ["alerts"], queryFn: () => api<AlertsResponse>("/api/alerts") });
  if (q.isLoading) return <div className="text-muted">Chargement…</div>;
  if (q.isError) return <div className="card text-down">{(q.error as Error).message}</div>;
  const d = q.data!;
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Alertes</h1>
        <p className="text-sm text-muted">
          Vérifiées après chaque synchronisation (toutes les 30 minutes) et après chaque mise à jour des cours. Elles s'affichent ici et, si tu le souhaites, sur Telegram.
          Ce sont des constats chiffrés, jamais des conseils d'achat ou de vente.
        </p>
      </div>
      <TelegramSetup data={d} />
      <Rules initial={d.config} />
      <History events={d.events} />
    </div>
  );
}

function useRunner() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setMsg(null);
    try {
      setMsg({ ok: true, text: await fn() });
      await qc.invalidateQueries({ queryKey: ["alerts"] });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return { busy, msg, run };
}

function TelegramSetup({ data }: { data: AlertsResponse }) {
  const [token, setToken] = useState("");
  const { busy, msg, run } = useRunner();
  const connected = !!data.telegramToken && !!data.config.telegramChatId;

  return (
    <div className="card">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium">Telegram (gratuit)</h2>
        <span className={`text-xs ${connected ? "text-up" : "text-muted"}`}>
          {connected ? `Connecté à ${data.config.telegramChatName ?? "ta conversation"}` : data.telegramToken ? "Bot enregistré, conversation à détecter" : "Non configuré"}
        </span>
      </div>

      <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-muted">
        <li>Dans Telegram, ouvre <a className="underline" href="https://t.me/BotFather" target="_blank" rel="noreferrer noopener">@BotFather</a>, envoie <code>/newbot</code>, choisis un nom puis un identifiant finissant par « bot ».</li>
        <li>BotFather te donne un jeton (ex. <code>123456789:AAH…</code>) : colle-le ci-dessous et clique sur « Enregistrer ».</li>
        <li>Ouvre ton nouveau bot dans Telegram et envoie-lui <code>/start</code>.</li>
        <li>Clique sur « Détecter ma conversation », puis sur « Envoyer un test ».</li>
      </ol>

      <div className="mt-3 flex flex-wrap gap-2">
        <input className="input max-w-md" placeholder={data.telegramToken ? `Jeton enregistré : ${data.telegramToken}` : "Jeton du bot"} value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
        <button className="btn" disabled={busy || !token.trim()} onClick={() => run(async () => {
          const r = await api<{ bot?: string }>("/api/alerts/telegram-token", { method: "PUT", body: { token: token.trim() } });
          setToken("");
          return `Bot @${r.bot} enregistré. Envoie-lui /start dans Telegram, puis clique sur « Détecter ma conversation ».`;
        })}>Enregistrer</button>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className="btn-ghost" disabled={busy || !data.telegramToken} onClick={() => run(async () => {
          const r = await api<{ name: string }>("/api/alerts/telegram-detect", { body: {} });
          return `Conversation détectée : ${r.name}.`;
        })}>Détecter ma conversation</button>
        <button className="btn-ghost" disabled={busy || !connected} onClick={() => run(async () => {
          await api("/api/alerts/test", { body: {} });
          return "Message de test envoyé : vérifie Telegram.";
        })}>Envoyer un test</button>
        {data.telegramToken && (
          <button className="btn-ghost" disabled={busy} onClick={() => run(async () => {
            await api("/api/alerts/telegram-token", { method: "PUT", body: { token: null } });
            return "Telegram déconnecté.";
          })}>Déconnecter</button>
        )}
      </div>
      {msg && <p className={`mt-2 text-sm ${msg.ok ? "text-up" : "text-down"}`}>{msg.text}</p>}
      <p className="mt-3 text-xs text-muted">
        Le jeton est chiffré sur ton ordinateur. Les messages transitent par les serveurs de Telegram : par défaut, seuls des pourcentages sont envoyés, jamais tes montants.
      </p>
    </div>
  );
}

function Rules({ initial }: { initial: AlertConfig }) {
  const [c, setC] = useState(initial);
  const { busy, msg, run } = useRunner();
  useEffect(() => setC(initial), [initial]);
  const set = <K extends keyof AlertConfig>(k: K, v: AlertConfig[K]) => setC((x) => ({ ...x, [k]: v }));
  const check = (k: "enabled" | "hideAmounts" | "concentration" | "jobErrors" | "dailySummary", label: string, hint?: string) => (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" checked={c[k]} onChange={(e) => set(k, e.target.checked)} />
      <span>{label}{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
    </label>
  );

  return (
    <div className="card">
      <h2 className="text-sm font-medium">Règles</h2>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <div className="space-y-3">
          {check("enabled", "Alertes activées")}
          <div>
            <label className="label">Variation du portefeuille sur 24 h (en %)</label>
            <input className="input max-w-[8rem]" type="number" min={0.5} max={50} step={0.5} value={c.portfolioMovePct} onChange={(e) => set("portfolioMovePct", Number(e.target.value))} />
          </div>
          <div>
            <label className="label">Variation d'une position entre deux clôtures (en %)</label>
            <input className="input max-w-[8rem]" type="number" min={1} max={90} step={1} value={c.positionMovePct} onChange={(e) => set("positionMovePct", Number(e.target.value))} />
          </div>
        </div>
        <div className="space-y-3">
          {check("concentration", "Dépassement des seuils de concentration", "Seuils réglés dans Paramètres › Profil. Un rappel par semaine au plus.")}
          {check("jobErrors", "Erreurs de synchronisation ou de mise à jour des cours")}
          {check("dailySummary", "Résumé quotidien")}
          {c.dailySummary && (
            <div className="pl-6">
              <label className="label">À partir de (heure de Paris)</label>
              <select className="input max-w-[8rem]" value={c.dailySummaryHour} onChange={(e) => set("dailySummaryHour", Number(e.target.value))}>
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{h} h</option>)}
              </select>
            </div>
          )}
          {check("hideAmounts", "Ne jamais envoyer de montants en euros sur Telegram", "Recommandé pour ta confidentialité : seuls les pourcentages sont envoyés.")}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn" disabled={busy} onClick={() => run(async () => {
          const { telegramChatId: _a, telegramChatName: _b, ...rest } = c;
          await api("/api/alerts/config", { method: "PUT", body: rest });
          return "Règles enregistrées.";
        })}>Enregistrer</button>
        <button className="btn-ghost" disabled={busy} onClick={() => run(async () => (await api<{ message: string }>("/api/alerts/check", { body: {} })).message)}>
          Vérifier maintenant
        </button>
      </div>
      {msg && <p className={`mt-2 text-sm ${msg.ok ? "text-up" : "text-down"}`}>{msg.text}</p>}
    </div>
  );
}

function History({ events }: { events: AlertsResponse["events"] }) {
  return (
    <div className="card">
      <h2 className="text-sm font-medium">Historique</h2>
      {events.length === 0 ? (
        <p className="mt-2 text-sm text-muted">Aucune alerte pour l'instant.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {events.map((e) => (
            <li key={e.id} className="py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{e.title}</span>
                <span className="text-xs text-muted">
                  {RULE_LABELS[e.rule] ?? e.rule} · {fmtDateTime(e.created_at)} ·{" "}
                  {e.sent_via === "telegram" ? "envoyée sur Telegram" : e.send_error ? <span className="text-down">échec Telegram : {e.send_error}</span> : "dans l'application"}
                </span>
              </div>
              <p className="whitespace-pre-line text-sm text-muted">{e.message}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
