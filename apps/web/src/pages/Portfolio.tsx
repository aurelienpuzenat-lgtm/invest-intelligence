import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, type Account, type Dashboard, type Position } from "../lib/api";
import { CLASS_LABELS, fmtDate, fmtDateTime, fmtEur, fmtPct, fmtQty, fmtSigned, fmtWeight, PLATFORM_LABELS, tone } from "../lib/format";

export default function PortfolioPage() {
  const dash = useQuery({ queryKey: ["dashboard"], queryFn: () => api<Dashboard>("/api/dashboard") });
  const [selected, setSelected] = useState<Position | null>(null);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Mon portefeuille</h1>
      <Accounts />
      <div className="card overflow-x-auto">
        <h2 className="mb-2 text-sm font-medium">Positions</h2>
        {dash.isLoading ? (
          <p className="text-sm text-muted">Chargement…</p>
        ) : !dash.data || dash.data.positions.length === 0 ? (
          <p className="text-sm text-muted">Aucune position. Importe un fichier CSV ci-dessus.</p>
        ) : (
          <table className="data min-w-[860px]">
            <thead>
              <tr>
                <th>Actif</th><th>Catégorie</th><th className="text-right">Quantité</th><th className="text-right">PRU</th>
                <th className="text-right">Cours</th><th className="text-right">Valeur</th><th className="text-right">+/- latente</th><th className="text-right">Poids</th>
              </tr>
            </thead>
            <tbody>
              {dash.data.positions.map((p) => (
                <tr key={p.instrumentId} className="cursor-pointer hover:bg-panel2" onClick={() => setSelected(p)}>
                  <td>
                    <div className="font-medium">{p.name}</div>
                    <div className="text-xs text-muted">{[p.symbol, p.isin].filter(Boolean).join(" · ")}</div>
                  </td>
                  <td className="text-muted">{CLASS_LABELS[p.assetClass] ?? p.assetClass}</td>
                  <td className="text-right tabular-nums">{fmtQty(p.quantity)}</td>
                  <td className="text-right tabular-nums">{fmtEur(p.avgPrice)}</td>
                  <td className="text-right tabular-nums">
                    {fmtEur(p.price)}
                    <div className={`text-[11px] ${p.priceEstimated ? "text-warn" : "text-muted"}`}>
                      {p.priceEstimated ? "estimé" : p.priceSource ? `${p.priceSource.provider} · ${p.priceSource.live ? fmtDateTime(p.priceSource.day) : fmtDate(p.priceSource.day)}` : ""}
                    </div>
                  </td>
                  <td className="text-right tabular-nums">{fmtEur(p.value)}</td>
                  <td className={`text-right tabular-nums ${tone(p.unrealizedPnl)}`}>
                    {fmtSigned(p.unrealizedPnl)}
                    <div className="text-[11px]">{fmtPct(p.unrealizedPct)}</div>
                  </td>
                  <td className="text-right tabular-nums">{fmtWeight(p.weight)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-3 text-xs text-muted">PRU : prix de revient unitaire (prix moyen pondéré, frais inclus). Clique sur une ligne pour le détail et la source du cours.</p>
      </div>
      {selected && <InstrumentPanel position={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

function Accounts() {
  const qc = useQueryClient();
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: () => api<Account[]>("/api/accounts") });
  const [platform, setPlatform] = useState<"trading212" | "bitpanda">("trading212");
  const create = useMutation({
    mutationFn: () => api("/api/accounts", { body: { platform, name: platform === "trading212" ? "Invest" : "Principal" } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["accounts"] }),
  });

  return (
    <div className="card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-medium">Comptes et imports</h2>
        <div className="flex gap-2">
          <select className="input w-auto" value={platform} onChange={(e) => setPlatform(e.target.value as "trading212" | "bitpanda")}>
            <option value="trading212">Trading 212</option>
            <option value="bitpanda">Bitpanda</option>
          </select>
          <button className="btn" onClick={() => create.mutate()} disabled={create.isPending}>Ajouter le compte</button>
        </div>
      </div>
      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        {accounts.data?.map((a) => <AccountCard key={a.id} account={a} />)}
        {accounts.data?.length === 0 && <p className="text-sm text-muted">Ajoute d'abord un compte Trading 212 ou Bitpanda.</p>}
      </div>
    </div>
  );
}

interface Preview {
  count: number;
  byType: Record<string, number>;
  from: string | null;
  to: string | null;
  skipped: number;
  issues: Array<{ line: number; message: string }>;
  issueCount: number;
}

const TYPE_LABELS: Record<string, string> = {
  buy: "achats", sell: "ventes", dividend: "dividendes", interest: "intérêts", deposit: "dépôts", withdrawal: "retraits",
  fee: "frais", transfer_in: "transferts entrants", transfer_out: "transferts sortants", reward: "récompenses",
};

function AccountCard({ account }: { account: Account }) {
  const qc = useQueryClient();
  const [file, setFile] = useState<{ name: string; content: string } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["accounts"] }), qc.invalidateQueries({ queryKey: ["dashboard"] }), qc.invalidateQueries({ queryKey: ["history"] })]);

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const m = await fn();
      if (m) setMessage(m);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    const content = await f.text();
    setFile({ name: f.name, content });
    await run(async () => {
      setPreview(await api<Preview>(`/api/accounts/${account.id}/import`, { body: { filename: f.name, content, dryRun: true } }));
    });
  };

  const confirmImport = () =>
    run(async () => {
      if (!file) return;
      const r = await api<{ inserted: number; duplicates: number; issues: unknown[] }>(`/api/accounts/${account.id}/import`, { body: { filename: file.name, content: file.content } });
      setPreview(null);
      setFile(null);
      await refresh();
      return `${r.inserted} transaction(s) importée(s), ${r.duplicates} déjà présente(s). Les cours sont récupérés en arrière-plan.`;
    });

  const saveKey = () =>
    run(async () => {
      const saved = await api<{ env?: string | null }>(`/api/accounts/${account.id}/api-key`, { method: "PUT", body: { apiKey: key, apiSecret: secret || undefined } });
      const envNote = saved.env === "demo" ? " (compte DÉMO détecté)" : "";
      setKey("");
      setSecret("");
      setShowKey(false);
      try {
        const r = await api<{ message: string }>(`/api/accounts/${account.id}/sync`, { body: {} });
        return `Clé enregistrée et testée${envNote}. ${r.message}`;
      } catch (e) {
        throw new Error(`Clé enregistrée, mais la première actualisation a échoué : ${(e as Error).message}`);
      } finally {
        await refresh();
      }
    });

  return (
    <div className="rounded-lg border border-line bg-bg/40 p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-medium">{PLATFORM_LABELS[account.platform]} · {account.name}</div>
          <div className="text-xs text-muted">
            {account.txCount} transaction(s) · {account.apiKey ? `clé API ${account.apiKey} · synchro ${fmtDateTime(account.lastSyncAt)}` : "sans clé API"}
          </div>
          {account.lastSyncStatus && <div className={`mt-1 text-xs ${account.lastSyncStatus.startsWith("Erreur") ? "text-down" : "text-muted"}`}>{account.lastSyncStatus}</div>}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <label className="btn-ghost cursor-pointer">
          Importer un CSV
          <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
        </label>
        <button className="btn-ghost" onClick={() => setShowKey((v) => !v)}>{account.apiKey ? "Changer la clé API" : "Clé API (lecture seule)"}</button>
        {account.apiKey && (
          <>
            <button className="btn-ghost" disabled={busy} onClick={() => run(async () => { const r = await api<{ message: string }>(`/api/accounts/${account.id}/sync`, { body: {} }); await refresh(); return r.message; })}>
              Actualiser
            </button>
            {account.platform === "trading212" && (
              <button className="btn-ghost" disabled={busy} onClick={() => run(async () => (await api<{ message: string }>(`/api/accounts/${account.id}/sync`, { body: { history: true } })).message)}>
                Récupérer l'historique
              </button>
            )}
          </>
        )}
      </div>

      {showKey && (
        <div className="mt-3 space-y-2 rounded-lg border border-line p-3">
          <p className="text-xs text-muted">
            {account.platform === "trading212"
              ? "Dans Trading 212, depuis ton compte Invest ou ISA : Paramètres › API (bêta) › Générer une clé. Coche uniquement « Account data », « Portfolio » et toutes les cases « History ». Ne coche jamais « Orders - Execute » ni « Pies - Write ». Laisse la restriction d'adresse IP vide. Copie la clé ET le secret : le secret n'est affiché qu'une seule fois. Compte réel ou démo : détecté automatiquement."
              : "Dans Bitpanda : Profil › Paramètres › Clé API. Coche uniquement « Balance » et « Trading » (lecture seule), plus « Transaction » si tu veux. Ne coche jamais « Trading-write », « Earn-write » ni « Card-write »."}
          </p>
          <input className="input" placeholder="Clé API" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
          {account.platform === "trading212" && <input className="input" placeholder="Secret API" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />}
          <div className="flex gap-2">
            <button className="btn" disabled={busy || !key} onClick={saveKey}>Tester et enregistrer</button>
            {account.apiKey && (
              <button className="btn-ghost" disabled={busy} onClick={() => run(async () => { await api(`/api/accounts/${account.id}/api-key`, { method: "PUT", body: { apiKey: null } }); await refresh(); return "Clé supprimée."; })}>
                Supprimer la clé
              </button>
            )}
          </div>
          <p className="text-xs text-muted">La clé est chiffrée sur ton ordinateur et n'est jamais réaffichée. Aucun mot de passe n'est demandé.</p>
        </div>
      )}

      {preview && (
        <div className="mt-3 rounded-lg border border-accent/40 p-3 text-sm">
          <div className="font-medium">Aperçu de « {file?.name} »</div>
          <p className="mt-1 text-muted">
            {preview.count} transaction(s) du {fmtDate(preview.from)} au {fmtDate(preview.to)} :{" "}
            {Object.entries(preview.byType).map(([t, n]) => `${n} ${TYPE_LABELS[t] ?? t}`).join(", ")}.
            {preview.skipped > 0 && ` ${preview.skipped} ligne(s) internes ignorées (conversions, staking).`}
          </p>
          {preview.issueCount > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer text-warn">{preview.issueCount} ligne(s) non importée(s)</summary>
              <ul className="mt-1 max-h-40 overflow-auto text-xs text-muted">
                {preview.issues.map((i, k) => <li key={k}>Ligne {i.line} : {i.message}</li>)}
              </ul>
            </details>
          )}
          <div className="mt-3 flex gap-2">
            <button className="btn" disabled={busy} onClick={confirmImport}>Importer</button>
            <button className="btn-ghost" onClick={() => { setPreview(null); setFile(null); }}>Annuler</button>
          </div>
          <p className="mt-2 text-xs text-muted">Les transactions déjà importées sont reconnues et ignorées : tu peux réimporter un export complet sans créer de doublons.</p>
        </div>
      )}

      {message && <p className="mt-2 text-sm text-up">{message}</p>}
      {error && <p className="mt-2 text-sm text-down">{error}</p>}
    </div>
  );
}

interface InstrumentDetail {
  instrument: { id: number; name: string | null; symbol: string | null; isin: string | null; asset_class: string; sector: string | null; country: string | null; country_source: string | null; price_provider: string | null; price_symbol: string | null; price_status: string | null };
  transactions: Array<{ type: string; executed_at: string; quantity: number | null; price: number | null; price_currency: string | null; amount: number; fees: number; note: string | null; platform: string; account: string }>;
  prices: Array<{ day: string }>;
}

function InstrumentPanel({ position, onClose }: { position: Position; onClose: () => void }) {
  const qc = useQueryClient();
  const detail = useQuery({ queryKey: ["instrument", position.instrumentId], queryFn: () => api<InstrumentDetail>(`/api/instruments/${position.instrumentId}`) });
  const [provider, setProvider] = useState<string>(position.priceProvider ?? (position.assetClass === "crypto" ? "coingecko" : "twelvedata"));
  const [symbol, setSymbol] = useState(position.priceSymbol ?? "");
  const [sector, setSector] = useState(position.sector ?? "");
  const [msg, setMsg] = useState<string | null>(null);

  const save = async () => {
    await api(`/api/instruments/${position.instrumentId}`, { method: "PATCH", body: { priceProvider: provider, priceSymbol: symbol || null, sector: sector || null } });
    await api("/api/prices/update", { body: {} });
    setMsg("Enregistré. Les cours sont en cours de récupération (quelques minutes avec l'offre gratuite).");
    await qc.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const inst = detail.data?.instrument;
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/50" onClick={onClose}>
      <div className="h-full w-full max-w-xl overflow-y-auto border-l border-line bg-panel p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-semibold">{position.name}</h2>
            <div className="text-xs text-muted">{[position.symbol, position.isin, CLASS_LABELS[position.assetClass]].filter(Boolean).join(" · ")}</div>
          </div>
          <button className="text-muted hover:text-text" onClick={onClose} aria-label="Fermer">✕</button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
          <div><div className="label">Valeur</div>{fmtEur(position.value)}</div>
          <div><div className="label">Coût de revient</div>{fmtEur(position.costBasis)}</div>
          <div><div className="label">Plus-value latente</div><span className={tone(position.unrealizedPnl)}>{fmtSigned(position.unrealizedPnl)} ({fmtPct(position.unrealizedPct)})</span></div>
          <div><div className="label">Plus-value réalisée</div>{fmtEur(position.realizedPnl)}</div>
          <div><div className="label">Dividendes nets</div>{fmtEur(position.dividends)}</div>
          <div><div className="label">Pays</div>{inst?.country ?? "Non disponible"}{inst?.country_source && <div className="text-[11px] text-muted">{inst.country_source}</div>}</div>
        </div>

        <div className="mt-5 rounded-lg border border-line p-3">
          <div className="text-sm font-medium">Source des cours</div>
          <p className="mt-1 text-xs text-muted">{inst?.price_status ?? "Pas encore de récupération."} {detail.data ? `${detail.data.prices.length} cours en base.` : ""}</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <div>
              <label className="label">Fournisseur</label>
              <select className="input" value={provider} onChange={(e) => setProvider(e.target.value)}>
                <option value="twelvedata">Twelve Data (actions, ETF)</option>
                <option value="coingecko">CoinGecko (crypto)</option>
                <option value="manual">Aucun (cours du courtier)</option>
              </select>
            </div>
            <div>
              <label className="label">Symbole chez le fournisseur</label>
              <input className="input" value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder={provider === "coingecko" ? "ex. bitcoin" : "ex. AIR|XPAR"} />
            </div>
            <div className="col-span-2">
              <label className="label">Secteur (saisie manuelle, facultatif)</label>
              <input className="input" value={sector} onChange={(e) => setSector(e.target.value)} placeholder="ex. Aéronautique" />
            </div>
          </div>
          <p className="mt-2 text-xs text-muted">Twelve Data : SYMBOLE|MIC (XPAR Paris, XETR Xetra, XAMS Amsterdam, XLON Londres, XNAS Nasdaq, XNYS New York). CoinGecko : identifiant de la page de la crypto.</p>
          <button className="btn mt-3" onClick={() => void save()}>Enregistrer</button>
          {msg && <p className="mt-2 text-xs text-up">{msg}</p>}
        </div>

        <h3 className="mt-5 text-sm font-medium">Transactions</h3>
        <table className="data mt-2">
          <tbody>
            {detail.data?.transactions.map((t, i) => (
              <tr key={i}>
                <td className="whitespace-nowrap text-muted">{fmtDate(t.executed_at)}</td>
                <td>{TYPE_LABELS[t.type] ?? t.type}<div className="text-[11px] text-muted">{PLATFORM_LABELS[t.platform]}</div></td>
                <td className="text-right tabular-nums">{t.quantity !== null ? fmtQty(Number(t.quantity)) : ""}</td>
                <td className="text-right tabular-nums">{fmtEur(Number(t.amount))}{t.note && <div className="text-[11px] text-warn">{t.note}</div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
