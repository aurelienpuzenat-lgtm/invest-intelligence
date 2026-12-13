import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import Stat from "../components/Stat";
import { api, type CryptoOverview, type CoinRow } from "../lib/api";
import { fmtDate, fmtDateTime, fmtEur, fmtPct, tone } from "../lib/format";

/** Montants abrégés à la française : k, M (millions), Md (milliards). */
const fmtCompact = (n: number | null) => {
  if (n === null) return "–";
  const f = (x: number, d: number) => x.toLocaleString("fr-FR", { maximumFractionDigits: d });
  if (n >= 1e9) return `${f(n / 1e9, n >= 1e11 ? 0 : 1)} Md €`;
  if (n >= 1e6) return `${f(n / 1e6, 1)} M €`;
  if (n >= 1e3) return `${f(n / 1e3, 1)} k €`;
  return `${f(n, 2)} €`;
};
const fmtPrice = (n: number | null) =>
  n === null ? "–" : n.toLocaleString("fr-FR", { style: "currency", currency: "EUR", maximumSignificantDigits: n < 1 ? 4 : undefined, maximumFractionDigits: n < 1 ? undefined : 2 });
/** Les variations CoinGecko sont en pourcentage (5 = 5 %). */
const p100 = (n: number | null) => (n === null ? null : n / 100);

type SortKey = "rank" | "change24h" | "change7d" | "change30d" | "athChangePct";
const SORTS: Array<{ key: SortKey; label: string }> = [
  { key: "rank", label: "Capitalisation" },
  { key: "change24h", label: "Variation 24 h" },
  { key: "change7d", label: "Variation 7 j" },
  { key: "change30d", label: "Variation 30 j" },
  { key: "athChangePct", label: "Écart au plus haut historique" },
];

function Sparkline({ data }: { data: number[] }) {
  if (data.length < 2) return <span className="text-xs text-muted">–</span>;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const w = 96;
  const h = 28;
  const pts = data.map((v, i) => `${((i / (data.length - 1)) * w).toFixed(1)},${(h - ((v - min) / (max - min || 1)) * h).toFixed(1)}`).join(" ");
  const up = data[data.length - 1]! >= data[0]!;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline points={pts} fill="none" stroke={up ? "var(--color-up)" : "var(--color-down)"} strokeWidth="1.5" />
    </svg>
  );
}

function SourceLine({ fetchedAt, stale, error, source }: { fetchedAt: string | null; stale: boolean; error: string | null; source: string }) {
  return (
    <div className={`text-xs ${stale ? "text-warn" : "text-muted"}`}>
      Source : {source} · {fetchedAt ? `données du ${fmtDateTime(fetchedAt)}` : "non disponibles"}
      {stale && error && ` · actualisation impossible (${error}), dernières données connues affichées`}
    </div>
  );
}

export default function CryptoPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["crypto"], queryFn: () => api<CryptoOverview>("/api/crypto"), staleTime: 5 * 60_000 });
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortKey>("rank");
  const [onlyHeld, setOnlyHeld] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selected, setSelected] = useState<CoinRow | null>(null);

  const refresh = async () => {
    setRefreshing(true);
    try {
      qc.setQueryData(["crypto"], await api<CryptoOverview>("/api/crypto?force=1"));
    } finally {
      setRefreshing(false);
    }
  };

  const coins = useMemo(() => {
    const list = q.data?.markets.coins ?? [];
    const s = search.trim().toLowerCase();
    const filtered = list.filter((c) => (!onlyHeld || c.held) && (!s || c.name.toLowerCase().includes(s) || c.symbol.toLowerCase().includes(s)));
    return [...filtered].sort((a, b) => {
      if (sort === "rank") return (a.rank ?? 1e9) - (b.rank ?? 1e9);
      return (b[sort] ?? -1e9) - (a[sort] ?? -1e9);
    });
  }, [q.data, search, sort, onlyHeld]);

  if (q.isLoading) return <div className="text-muted">Chargement des données CoinGecko…</div>;
  if (q.isError) return <div className="card text-down">{(q.error as Error).message}</div>;
  const d = q.data!;
  const g = d.global.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Cryptomonnaies</h1>
          <p className="text-sm text-muted">Les 100 premières cryptomonnaies par capitalisation, en euros. Ce classement n'est pas une recommandation.</p>
        </div>
        <button className="btn-ghost" disabled={refreshing} onClick={refresh}>{refreshing ? "Actualisation…" : "Actualiser"}</button>
      </div>

      {!d.hasKey && (
        <div className="card border-warn/40 text-sm text-muted">
          Sans clé CoinGecko, l'accès public est plus limité et peut échouer aux heures chargées. Une clé « Demo » gratuite s'ajoute dans Paramètres.
        </div>
      )}

      <section className="space-y-2">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Capitalisation totale" value={fmtCompact(g?.totalMarketCapEur ?? null)} sub={g?.marketCapChange24h != null ? <span className={tone(g.marketCapChange24h)}>{fmtPct(p100(g.marketCapChange24h))} sur 24 h</span> : undefined} />
          <Stat label="Volume 24 h" value={fmtCompact(g?.totalVolumeEur ?? null)} />
          <Stat label="Part du Bitcoin" value={g?.btcDominance != null ? fmtPct(g.btcDominance / 100).replace("+", "") : "–"} sub="de la capitalisation totale" />
          <Stat label="Part de l'Ethereum" value={g?.ethDominance != null ? fmtPct(g.ethDominance / 100).replace("+", "") : "–"} sub={g?.activeCryptos ? `${g.activeCryptos.toLocaleString("fr-FR")} cryptos suivies` : undefined} />
        </div>
        <SourceLine fetchedAt={d.global.fetchedAt} stale={d.global.stale} error={d.global.error} source={d.source} />
      </section>

      {d.trending.coins.length > 0 && (
        <section className="card">
          <h2 className="text-sm font-medium">Les plus recherchées sur CoinGecko (24 h)</h2>
          <p className="mt-1 text-xs text-muted">Popularité des recherches, pas un signal de qualité. Les petites cryptos très recherchées sont souvent très volatiles.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {d.trending.coins.map((t) => (
              <span key={t.id} className="rounded-lg border border-line px-2 py-1 text-xs">
                <span className="font-medium">{t.symbol}</span> <span className="text-muted">{t.name}</span>
                {t.rank && <span className="text-muted"> · rang {t.rank}</span>}
                {t.change24h !== null && <span className={`ml-1 ${tone(t.change24h)}`}>{fmtPct(p100(t.change24h))}</span>}
              </span>
            ))}
          </div>
          <div className="mt-2"><SourceLine fetchedAt={d.trending.fetchedAt} stale={d.trending.stale} error={d.trending.error} source={d.source} /></div>
        </section>
      )}

      <section className="card">
        <div className="flex flex-wrap items-center gap-2">
          <input className="input max-w-xs" placeholder="Rechercher (nom ou symbole)" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className="input max-w-xs" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
            {SORTS.map((s) => <option key={s.key} value={s.key}>Trier : {s.label}</option>)}
          </select>
          <label className="flex items-center gap-2 text-sm text-muted">
            <input type="checkbox" checked={onlyHeld} onChange={(e) => setOnlyHeld(e.target.checked)} /> Seulement celles que je détiens
          </label>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="data">
            <thead>
              <tr>
                <th>#</th><th>Nom</th><th className="text-right">Cours</th><th className="text-right">1 h</th><th className="text-right">24 h</th>
                <th className="text-right">7 j</th><th className="text-right">30 j</th><th className="text-right">Capitalisation</th>
                <th className="text-right">Volume 24 h</th><th className="text-right">vs plus haut</th><th>7 jours</th>
              </tr>
            </thead>
            <tbody>
              {coins.map((c) => (
                <tr key={c.id} className="cursor-pointer hover:bg-panel2" onClick={() => setSelected(c)}>
                  <td className="text-muted">{c.rank ?? "–"}</td>
                  <td>
                    <span className="font-medium">{c.name}</span> <span className="text-muted">{c.symbol}</span>
                    {c.held && <span className="ml-2 rounded bg-accent/20 px-1.5 py-0.5 text-[10px] text-accent">détenue</span>}
                  </td>
                  <td className="text-right tabular-nums">{fmtPrice(c.price)}</td>
                  {[c.change1h, c.change24h, c.change7d, c.change30d].map((v, i) => (
                    <td key={i} className={`text-right tabular-nums ${tone(v)}`}>{fmtPct(p100(v))}</td>
                  ))}
                  <td className="text-right tabular-nums">{fmtCompact(c.marketCap)}</td>
                  <td className="text-right tabular-nums">{fmtCompact(c.volume24h)}</td>
                  <td className={`text-right tabular-nums ${tone(c.athChangePct)}`}>{fmtPct(p100(c.athChangePct))}</td>
                  <td><Sparkline data={c.sparkline} /></td>
                </tr>
              ))}
              {coins.length === 0 && <tr><td colSpan={11} className="py-6 text-center text-muted">Aucun résultat.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="mt-2"><SourceLine fetchedAt={d.markets.fetchedAt} stale={d.markets.stale} error={d.markets.error} source={d.source} /></div>
      </section>

      {selected && <CoinPanel coin={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

function CoinPanel({ coin: c, onClose }: { coin: CoinRow; onClose: () => void }) {
  const supplyPct = c.maxSupply && c.circulatingSupply ? c.circulatingSupply / c.maxSupply : null;
  const volToCap = c.volume24h && c.marketCap ? c.volume24h / c.marketCap : null;
  const facts: string[] = [];
  if (c.athChangePct !== null && c.athChangePct < -80) facts.push(`Le cours est ${Math.abs(c.athChangePct).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} % sous son plus haut historique.`);
  if (c.maxSupply === null) facts.push("Pas d'offre maximale déclarée : de nouvelles unités peuvent être créées sans plafond connu.");
  if (volToCap !== null && volToCap < 0.01) facts.push("Volume d'échange faible par rapport à la capitalisation (moins de 1 % par jour) : la liquidité peut être limitée.");
  if (c.change30d !== null && Math.abs(c.change30d) > 40) facts.push(`Variation de ${c.change30d.toFixed(0)} % sur 30 jours : volatilité très élevée.`);

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/50" onClick={onClose}>
      <div className="h-full w-full max-w-md overflow-y-auto border-l border-line bg-panel p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-semibold">{c.name} <span className="text-muted">{c.symbol}</span></h2>
            <div className="text-xs text-muted">Rang {c.rank ?? "?"} par capitalisation</div>
          </div>
          <button className="text-muted" onClick={onClose} aria-label="Fermer">✕</button>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
          <div><dt className="text-xs text-muted">Cours</dt><dd className="tabular-nums">{fmtPrice(c.price)}</dd></div>
          <div><dt className="text-xs text-muted">Variation 1 an</dt><dd className={tone(c.change1y)}>{fmtPct(p100(c.change1y))}</dd></div>
          <div><dt className="text-xs text-muted">Plus haut historique</dt><dd className="tabular-nums">{fmtPrice(c.ath)}</dd><dd className="text-xs text-muted">{c.athDate ? `le ${fmtDate(c.athDate)}` : ""}</dd></div>
          <div><dt className="text-xs text-muted">Écart au plus haut</dt><dd className={tone(c.athChangePct)}>{fmtPct(p100(c.athChangePct))}</dd></div>
          <div><dt className="text-xs text-muted">Capitalisation</dt><dd>{fmtEur(c.marketCap, true)}</dd></div>
          <div><dt className="text-xs text-muted">Volume 24 h</dt><dd>{fmtEur(c.volume24h, true)}</dd></div>
          <div><dt className="text-xs text-muted">Offre en circulation</dt><dd>{c.circulatingSupply?.toLocaleString("fr-FR", { maximumFractionDigits: 0 }) ?? "–"}</dd></div>
          <div><dt className="text-xs text-muted">Offre maximale</dt><dd>{c.maxSupply?.toLocaleString("fr-FR", { maximumFractionDigits: 0 }) ?? "Aucune déclarée"}</dd>{supplyPct !== null && <dd className="text-xs text-muted">{(supplyPct * 100).toFixed(0)} % déjà en circulation</dd>}</div>
        </dl>
        {facts.length > 0 && (
          <div className="mt-4 rounded-lg border border-warn/40 p-3">
            <div className="text-xs font-medium text-warn">Points de vigilance (faits, pas un avis)</div>
            <ul className="mt-1 list-disc space-y-1 pl-4 text-sm text-muted">{facts.map((f) => <li key={f}>{f}</li>)}</ul>
          </div>
        )}
        <p className="mt-4 text-xs text-muted">
          Source : CoinGecko{c.lastUpdated ? `, mis à jour le ${fmtDateTime(c.lastUpdated)}` : ""}.{" "}
          <a className="underline" href={`https://www.coingecko.com/en/coins/${encodeURIComponent(c.id)}`} target="_blank" rel="noreferrer noopener">Voir la fiche CoinGecko</a>
        </p>
      </div>
    </div>
  );
}
