import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, type FlagRow, type FlagsResponse } from "../lib/api";
import { fmtDateTime, fmtWeight } from "../lib/format";

const SEV = {
  eleve: { label: "Signal fort", cls: "border-down/50 bg-down/10 text-down" },
  moyen: { label: "À surveiller", cls: "border-warn/50 bg-warn/10 text-warn" },
};

function Item({ r }: { r: FlagRow }) {
  const strong = r.flags.filter((f) => f.severity === "eleve").length;
  return (
    <div className="card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="font-medium">{r.name} <span className="text-muted">{r.symbol}</span></div>
          <div className="text-xs text-muted">{r.held ? `Détenu${r.weight !== null ? ` · ${fmtWeight(r.weight)} du portefeuille` : ""}` : "Liste de suivi"}</div>
        </div>
        <span className={`rounded px-2 py-0.5 text-xs ${r.flags.length === 0 ? "bg-up/15 text-up" : strong ? "bg-down/15 text-down" : "bg-warn/15 text-warn"}`}>
          {r.status !== "ok" ? "Non analysé" : r.flags.length === 0 ? "Aucun signal" : `${r.flags.length} signal${r.flags.length > 1 ? "s" : ""}`}
        </span>
      </div>
      {r.status !== "ok" && <p className="mt-2 text-sm text-muted">{r.reason ?? "Données en cours de téléchargement…"}</p>}
      {r.flags.length > 0 && (
        <ul className="mt-3 space-y-2">
          {r.flags.map((f) => (
            <li key={f.id} className={`rounded-lg border p-2 text-sm ${SEV[f.severity].cls}`}>
              <div className="font-medium">{SEV[f.severity].label} : {f.title}</div>
              <div className="text-text/80">{f.detail}</div>
              <div className="mt-0.5 text-xs opacity-80">Seuil : {f.threshold}</div>
            </li>
          ))}
        </ul>
      )}
      {r.status === "ok" && <p className="mt-2 text-xs text-muted">Source : {r.source}, données du {fmtDateTime(r.fetchedAt)}.</p>}
    </div>
  );
}

export default function FlagsPage() {
  const q = useQuery({
    queryKey: ["flags"],
    queryFn: () => api<FlagsResponse>("/api/flags"),
    refetchInterval: (query) => (query.state.data?.refreshing ? 4000 : false),
  });
  const [onlyFlagged, setOnlyFlagged] = useState(true);
  if (q.isLoading) return <div className="text-muted">Chargement…</div>;
  if (q.isError) return <div className="card text-down">{(q.error as Error).message}</div>;
  const d = q.data!;
  const show = (rows: FlagRow[]) => (onlyFlagged ? rows.filter((r) => r.flags.length > 0 || r.status !== "ok") : rows);
  const stocks = show(d.stocks);
  const cryptos = show(d.cryptos);
  const flaggedCount = [...d.stocks, ...d.cryptos].filter((r) => r.flags.length > 0).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Investissements à éviter : signaux d'alerte</h1>
        <p className="max-w-3xl text-sm text-muted">
          Des constats chiffrés sur tes actions, ta liste de suivi et tes cryptos : pertes, dette, trésorerie, chute du cours, faible liquidité.
          Chaque signal indique la valeur, le seuil utilisé, la source et la date. Un signal n'est pas une prévision ni une recommandation de vendre :
          c'est un point à vérifier, par exemple dans le dernier rapport annuel de l'entreprise.
        </p>
      </div>

      {!d.hasKey && (
        <div className="card border-warn/40 text-sm text-muted">
          Les signaux sur les actions utilisent ta clé Finnhub gratuite : ajoute-la dans <Link className="underline" to="/parametres">Paramètres</Link>.
        </div>
      )}

      <div className="flex flex-wrap items-center gap-4 text-sm">
        <span className="text-muted">{flaggedCount} titre(s) avec au moins un signal{d.refreshing ? " · analyse en cours…" : ""}</span>
        <label className="flex items-center gap-2 text-muted">
          <input type="checkbox" checked={onlyFlagged} onChange={(e) => setOnlyFlagged(e.target.checked)} /> Masquer les titres sans signal
        </label>
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-medium">Actions</h2>
        {stocks.length === 0 ? (
          <p className="text-sm text-muted">{d.stocks.length === 0 ? "Aucune action détenue ou suivie (voir Analyse des actions)." : "Aucun signal sur tes actions."}</p>
        ) : (
          <div className="grid items-start gap-3 md:grid-cols-2">{stocks.map((r) => <Item key={`s-${r.symbol}-${r.name}`} r={r} />)}</div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-medium">Cryptomonnaies détenues</h2>
        {d.cryptoError && <p className="text-sm text-warn">Données crypto indisponibles : {d.cryptoError}</p>}
        {cryptos.length === 0 ? (
          <p className="text-sm text-muted">{d.cryptos.length === 0 ? "Aucune crypto détenue parmi les 100 premières suivies par CoinGecko." : "Aucun signal sur tes cryptos."}</p>
        ) : (
          <div className="grid items-start gap-3 md:grid-cols-2">{cryptos.map((r) => <Item key={`c-${r.symbol}`} r={r} />)}</div>
        )}
      </section>

      <details className="card">
        <summary className="cursor-pointer text-sm font-medium">Liste des règles</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">
          <li>Actions : marge nette négative ; chiffre d'affaires en baisse de plus de 10 % sur un an ; bénéfice par action en baisse de plus de 30 % ; dette supérieure à 2 fois les capitaux propres, ou capitaux propres négatifs ; liquidité courante inférieure à 1 ; dividende supérieur au bénéfice ; cours en baisse de plus de 30 % sur un an ; bêta supérieur à 2.</li>
          <li>Cryptos : plus de 80 % sous le record historique ; volume quotidien inférieur à 1 % de la capitalisation ; baisse de plus de 40 % en 30 jours ; pas d'offre maximale (hors 20 premières).</li>
          <li>Une donnée non publiée ne déclenche jamais de signal : elle est simplement absente. Certains ratios (dette, liquidité) sont normaux pour les banques et assurances.</li>
        </ul>
      </details>
    </div>
  );
}
