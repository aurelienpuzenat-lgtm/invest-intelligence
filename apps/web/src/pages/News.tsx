import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, type NewsItem, type NewsResponse } from "../lib/api";
import { fmtDateTime } from "../lib/format";

type Tab = "mine" | "market" | "crypto";

function ago(iso: string) {
  const h = (Date.now() - new Date(iso).getTime()) / 3_600_000;
  if (h < 1) return "il y a moins d'une heure";
  if (h < 24) return `il y a ${Math.floor(h)} h`;
  const d = Math.floor(h / 24);
  return `il y a ${d} jour${d > 1 ? "s" : ""}`;
}

function Article({ n, tag }: { n: NewsItem; tag?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        {tag && <span className="rounded bg-accent/15 px-1.5 py-0.5 text-accent">{tag}</span>}
        <span className="font-medium text-text/80">{n.source}</span>
        <span title={fmtDateTime(n.datetime)}>{fmtDateTime(n.datetime)} · {ago(n.datetime)}</span>
      </div>
      <a className="mt-1 block font-medium hover:underline" href={n.url} target="_blank" rel="noreferrer noopener">{n.headline}</a>
      {n.summary && (
        <p className={`mt-1 text-sm text-muted ${open ? "" : "line-clamp-2"}`} onClick={() => setOpen((v) => !v)}>{n.summary}</p>
      )}
    </li>
  );
}

export default function NewsPage() {
  const q = useQuery({
    queryKey: ["news"],
    queryFn: () => api<NewsResponse>("/api/news"),
    refetchInterval: (query) => (query.state.data?.refreshing ? 5000 : false),
  });
  const [tab, setTab] = useState<Tab>("mine");
  const [company, setCompany] = useState("");
  const [search, setSearch] = useState("");

  const mine = useMemo(() => {
    const all = (q.data?.companies ?? [])
      .filter((c) => !company || c.symbol === company)
      .flatMap((c) => c.items.map((n) => ({ n, tag: c.name })));
    const seen = new Set<string>();
    return all
      .filter(({ n }) => (seen.has(n.url) ? false : (seen.add(n.url), true)))
      .sort((a, b) => b.n.datetime.localeCompare(a.n.datetime));
  }, [q.data, company]);

  if (q.isLoading) return <div className="text-muted">Chargement des actualités…</div>;
  if (q.isError) return <div className="card text-down">{(q.error as Error).message}</div>;
  const d = q.data!;
  const s = search.trim().toLowerCase();
  const match = (n: NewsItem) => !s || n.headline.toLowerCase().includes(s) || n.summary.toLowerCase().includes(s);
  const feed = tab === "market" ? d.market : tab === "crypto" ? d.crypto : null;
  const withNews = d.companies.filter((c) => c.items.length > 0).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Actualités</h1>
        <p className="max-w-3xl text-sm text-muted">
          Les dernières nouvelles sur les entreprises que tu détiens ou suis, et l'actualité des marchés et des cryptos.
          Chaque article indique son média et sa date ; clique sur le titre pour le lire sur le site d'origine. Les articles sont le plus souvent en anglais.
        </p>
      </div>

      {!d.hasKey ? (
        <div className="card border-warn/40 text-sm text-muted">
          Les actualités utilisent ta clé Finnhub gratuite : ajoute-la dans <Link className="underline" to="/parametres">Paramètres</Link>.
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-line p-0.5">
              {([["mine", "Mes entreprises"], ["market", "Marchés"], ["crypto", "Crypto"]] as const).map(([k, l]) => (
                <button key={k} className={`rounded-md px-3 py-1.5 text-sm ${tab === k ? "bg-panel2 text-text" : "text-muted"}`} onClick={() => setTab(k)}>{l}</button>
              ))}
            </div>
            {tab === "mine" && (
              <select className="input max-w-xs" value={company} onChange={(e) => setCompany(e.target.value)}>
                <option value="">Toutes mes entreprises</option>
                {d.companies.map((c) => <option key={c.symbol} value={c.symbol}>{c.name} ({c.items.length})</option>)}
              </select>
            )}
            <input className="input max-w-xs" placeholder="Rechercher dans les titres" value={search} onChange={(e) => setSearch(e.target.value)} />
            {d.refreshing && <span className="text-sm text-muted">Téléchargement en cours…</span>}
          </div>

          <div className="card">
            {tab === "mine" ? (
              <>
                {d.companies.length === 0 && <p className="text-sm text-muted">Aucune action détenue ni suivie. Ajoute des entreprises dans « Analyse des actions ».</p>}
                <ul className="divide-y divide-line">{mine.filter(({ n }) => match(n)).map(({ n, tag }) => <Article key={`${tag}-${n.id}`} n={n} tag={tag} />)}</ul>
                {d.companies.length > 0 && mine.length === 0 && !d.refreshing && (
                  <p className="text-sm text-muted">Aucun article sur les 7 derniers jours. La source gratuite couvre surtout les entreprises américaines.</p>
                )}
                <p className="mt-3 text-xs text-muted">
                  Source : {d.source}, 7 derniers jours, mise à jour toutes les heures. {withNews}/{d.companies.length} entreprise(s) avec au moins un article.
                </p>
              </>
            ) : (
              feed && (
                <>
                  <ul className="divide-y divide-line">{feed.items.filter(match).map((n) => <Article key={n.id} n={n} />)}</ul>
                  {feed.items.length === 0 && <p className="text-sm text-muted">Aucun article disponible.</p>}
                  <p className={`mt-3 text-xs ${feed.stale ? "text-warn" : "text-muted"}`}>
                    Source : {d.source}, données du {fmtDateTime(feed.fetchedAt)}.{feed.stale && feed.error ? ` Actualisation impossible (${feed.error}).` : ""}
                  </p>
                </>
              )
            )}
          </div>
          <p className="text-xs text-muted">Les articles sont rédigés par des médias tiers : leur contenu n'engage que leurs auteurs et n'est pas vérifié par l'application.</p>
        </>
      )}
    </div>
  );
}
