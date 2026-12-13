import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type Profile } from "../lib/api";
import { fmtDateTime } from "../lib/format";

interface SettingsResponse {
  profile: Profile;
  providerKeys: Record<ProviderId, string | null>;
}

type ProviderId = "twelvedata" | "coingecko" | "finnhub" | "groq" | "anthropic";

const PROVIDERS: Array<{ id: ProviderId; name: string; text: string; url: string; badge?: string }> = [
  {
    id: "twelvedata",
    name: "Twelve Data",
    text: "Cours de clôture des actions et ETF. Offre gratuite : 800 crédits par jour, sans carte bancaire.",
    url: "https://twelvedata.com/register",
  },
  {
    id: "coingecko",
    name: "CoinGecko (Demo)",
    text: "Cours des cryptomonnaies. Facultatif : sans clé, l'application tente l'accès public, plus limité.",
    url: "https://www.coingecko.com/en/api/pricing",
  },
  {
    id: "finnhub",
    name: "Finnhub",
    text: "Indicateurs financiers des entreprises pour la note sur 100 (rentabilité, dette, croissance…). Offre gratuite : 60 appels par minute.",
    url: "https://finnhub.io/register",
  },
  {
    id: "groq",
    name: "Groq",
    text: "IA gratuite pour l'Assistant IA. Ton portefeuille ne lui est envoyé que si tu l'autorises dans l'Assistant.",
    url: "https://console.groq.com/keys",
    badge: "Assistant IA",
  },
  {
    id: "anthropic",
    name: "Claude (Anthropic) — payant, facultatif",
    text: "IA plus fiable pour l'Assistant IA. Payée à l'usage avec un crédit prépayé (à partir de 5 $), indépendant de l'abonnement claude.ai : quelques centimes par question avec Opus 5.5, environ un dixième de centime avec Haiku 5.5. Crée la clé dans « API Keys » après avoir ajouté du crédit dans « Billing ».",
    url: "https://console.anthropic.com/settings/keys",
    badge: "Assistant IA",
  },
];

export default function SettingsPage() {
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api<SettingsResponse>("/api/settings") });
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Paramètres</h1>
      {settings.data && <ProfileForm initial={settings.data.profile} />}
      {settings.data && <ProviderKeys keys={settings.data.providerKeys} />}
      <div className="card text-sm">
        <h2 className="text-sm font-medium">Assistant IA</h2>
        <p className="mt-1 text-xs text-muted">
          Ici, tu colles seulement les clés Groq ou Claude (ci-dessus). Le choix de l'IA, du modèle et de ce qui est envoyé (portefeuille, montants) se fait
          en haut de la page Assistant IA.
        </p>
        <Link className="btn mt-2 inline-block" to="/assistant#reglages">Ouvrir les réglages de l'assistant</Link>
      </div>
      <Jobs />
      <div className="card">
        <h2 className="text-sm font-medium">Mes données</h2>
        <p className="mt-1 text-sm text-muted">Tout reste sur ton ordinateur. Tu peux exporter l'intégralité de tes données (hors clés secrètes) au format JSON.</p>
        <a className="btn-ghost mt-3" href="/api/export">Exporter mes données</a>
      </div>
    </div>
  );
}

function ProfileForm({ initial }: { initial: Profile }) {
  const qc = useQueryClient();
  const [p, setP] = useState<Profile>(initial);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => setP(initial), [initial]);

  const save = async () => {
    try {
      await api("/api/settings/profile", { method: "PUT", body: p });
      setMsg("Profil enregistré.");
      await qc.invalidateQueries({ queryKey: ["dashboard"] });
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  const num = (k: keyof Profile) => (e: React.ChangeEvent<HTMLInputElement>) => setP({ ...p, [k]: e.target.value === "" ? null : Number(e.target.value) });

  return (
    <div className="card">
      <h2 className="text-sm font-medium">Profil investisseur</h2>
      <p className="mt-1 text-xs text-muted">
        Réglages de départ prudents, à adapter à ta situation. Ils servent à signaler des concentrations et, en phase 2, à orienter les analyses ; l'application ne te dira jamais quoi acheter.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label className="label">Horizon d'investissement</label>
          <select className="input" value={p.horizon} onChange={(e) => setP({ ...p, horizon: e.target.value as Profile["horizon"] })}>
            <option value="court">Court (moins de 3 ans)</option>
            <option value="moyen">Moyen (3 à 8 ans)</option>
            <option value="long">Long (plus de 8 ans)</option>
          </select>
        </div>
        <div>
          <label className="label">Tolérance au risque</label>
          <select className="input" value={p.risk} onChange={(e) => setP({ ...p, risk: e.target.value as Profile["risk"] })}>
            <option value="prudent">Prudent</option>
            <option value="equilibre">Équilibré</option>
            <option value="dynamique">Dynamique</option>
          </select>
        </div>
        <div>
          <label className="label">Capital total (facultatif, €)</label>
          <input className="input" type="number" min={0} value={p.capital ?? ""} onChange={num("capital")} placeholder="Non renseigné" />
        </div>
        <div>
          <label className="label">Poids maximal d'une ligne (%)</label>
          <input className="input" type="number" min={1} max={100} value={p.maxLinePct} onChange={num("maxLinePct")} />
        </div>
        <div>
          <label className="label">Poids maximal d'un secteur (%)</label>
          <input className="input" type="number" min={1} max={100} value={p.maxSectorPct} onChange={num("maxSectorPct")} />
        </div>
        <div>
          <label className="label">Part maximale en crypto (%)</label>
          <input className="input" type="number" min={0} max={100} value={p.maxCryptoPct} onChange={num("maxCryptoPct")} />
        </div>
        <div>
          <label className="label">Part maximale en titres spéculatifs (%)</label>
          <input className="input" type="number" min={0} max={100} value={p.maxSpeculativePct} onChange={num("maxSpeculativePct")} />
        </div>
      </div>
      <button className="btn mt-4" onClick={() => void save()}>Enregistrer le profil</button>
      {msg && <p className="mt-2 text-sm text-muted">{msg}</p>}
    </div>
  );
}

function ProviderKeys({ keys }: { keys: SettingsResponse["providerKeys"] }) {
  const qc = useQueryClient();
  const [values, setValues] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);

  const save = async (id: string, key: string | null) => {
    await api(`/api/settings/provider-keys/${id}`, { method: "PUT", body: { key } });
    setValues((v) => ({ ...v, [id]: "" }));
    await qc.invalidateQueries({ queryKey: ["settings"] });
    if (key && id !== "groq" && id !== "anthropic") {
      await api("/api/prices/update", { body: {} });
      setMsg("Clé enregistrée. Récupération des cours lancée : avec l'offre gratuite, compte environ 8 secondes par titre.");
    } else setMsg("Enregistré.");
  };

  return (
    <div className="card">
      <h2 className="text-sm font-medium">Sources de données et IA</h2>
      <p className="mt-1 text-xs text-muted">Les clés sont chiffrées sur ton ordinateur. Toutes sont gratuites sauf Claude, qui est facultatif. Offres réservées à un usage personnel.</p>
      <div className="mt-4 space-y-4">
        {PROVIDERS.map((p) => (
          <div key={p.id} className="grid gap-2 md:grid-cols-[1fr_minmax(0,22rem)] md:items-end">
            <div>
              <div className="text-sm font-medium">
                {p.name} {p.badge && <span className="ml-1 rounded bg-bg px-1.5 py-0.5 text-[10px] text-muted">{p.badge}</span>}
              </div>
              <div className="text-xs text-muted">{p.text} <a className="underline" href={p.url} target="_blank" rel="noreferrer">Obtenir une clé</a></div>
              <div className="text-xs">{keys[p.id] ? `Clé enregistrée : ${keys[p.id]}` : <span className="text-muted">Aucune clé</span>}</div>
            </div>
            <div className="flex gap-2">
              <input className="input" placeholder="Coller la clé" value={values[p.id] ?? ""} onChange={(e) => setValues({ ...values, [p.id]: e.target.value })} autoComplete="off" />
              <button className="btn" disabled={!values[p.id]} onClick={() => void save(p.id, values[p.id] ?? null)}>OK</button>
              {keys[p.id] && <button className="btn-ghost" onClick={() => void save(p.id, null)}>Retirer</button>}
            </div>
          </div>
        ))}
      </div>
      {msg && <p className="mt-3 text-sm text-up">{msg}</p>}
    </div>
  );
}

function Jobs() {
  const jobs = useQuery({
    queryKey: ["jobs"],
    queryFn: () => api<Array<{ job: string; started_at: string; finished_at: string | null; status: string; message: string | null }>>("/api/jobs"),
    refetchInterval: 15_000,
  });
  const label = (j: string) => (j === "prices" ? "Cours et taux de change" : j.startsWith("sync-history") ? "Historique Trading 212" : j.startsWith("sync") ? "Synchronisation courtier" : j);
  return (
    <div className="card overflow-x-auto">
      <h2 className="text-sm font-medium">Tâches automatiques</h2>
      <p className="mt-1 text-xs text-muted">Positions toutes les 30 min (avec clé API), cours chaque soir à 23 h et au démarrage, historique Trading 212 chaque nuit.</p>
      <table className="data mt-2">
        <tbody>
          {jobs.data?.map((j, i) => (
            <tr key={i}>
              <td className="whitespace-nowrap text-muted">{fmtDateTime(j.started_at)}</td>
              <td>{label(j.job)}</td>
              <td className={j.status === "error" ? "text-down" : j.status === "ok" ? "text-up" : "text-muted"}>{j.status === "ok" ? "OK" : j.status === "error" ? "Erreur" : "En cours"}</td>
              <td className="text-xs text-muted">{j.message}</td>
            </tr>
          ))}
          {jobs.data?.length === 0 && <tr><td className="text-muted">Aucune tâche exécutée pour l'instant.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
