import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { api, type StartupsResponse } from "../lib/api";
import { fmtDateTime } from "../lib/format";

const SCOPES = ["France", "Europe", "Monde"];

export default function StartupsPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["startups"], queryFn: () => api<StartupsResponse>("/api/startups") });
  const [onlyRaises, setOnlyRaises] = useState(true);
  const [scope, setScope] = useState("");
  const [onlyKeywords, setOnlyKeywords] = useState(false);
  const [newKw, setNewKw] = useState("");
  const [search, setSearch] = useState("");

  const kws = q.data?.keywords ?? [];
  const matchKw = (t: string) => kws.filter((k) => t.toLowerCase().includes(k.toLowerCase()));

  const items = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (q.data?.items ?? []).filter(
      (i) =>
        (!onlyRaises || i.fundraising) &&
        (!scope || i.scope === scope) &&
        (!onlyKeywords || matchKw(`${i.title} ${i.summary}`).length > 0) &&
        (!s || `${i.title} ${i.summary}`.toLowerCase().includes(s)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data, onlyRaises, scope, onlyKeywords, search]);

  const saveKeywords = async (list: string[]) => {
    const r = await api<{ keywords: string[] }>("/api/startups/keywords", { method: "PUT", body: { keywords: list } });
    qc.setQueryData<StartupsResponse>(["startups"], (old) => (old ? { ...old, keywords: r.keywords } : old));
  };

  if (q.isLoading) return <div className="text-muted">Chargement des flux…</div>;
  if (q.isError) return <div className="card text-down">{(q.error as Error).message}</div>;
  const d = q.data!;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Startups</h1>
        <p className="max-w-3xl text-sm text-muted">
          Les levées de fonds annoncées par les startups, relevées dans des médias spécialisés (France, Europe, monde), et un guide pour comprendre
          comment un particulier peut y investir, et avec quels risques. Une levée de fonds n'est pas un gage de réussite.
        </p>
      </div>

      <div className="card">
        <h2 className="text-sm font-medium">Mes mots-clés suivis</h2>
        <p className="mt-1 text-xs text-muted">Un nom de startup, un secteur (« fintech », « IA », « santé »)… Les articles qui les citent sont mis en avant.</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {kws.map((k) => (
            <span key={k} className="flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-xs">
              {k}
              <button className="text-muted hover:text-down" aria-label={`Retirer ${k}`} onClick={() => void saveKeywords(kws.filter((x) => x !== k))}>✕</button>
            </span>
          ))}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (newKw.trim()) void saveKeywords([...kws, newKw.trim()]).then(() => setNewKw(""));
            }}
          >
            <input className="input w-48 py-1" placeholder="Ajouter un mot-clé" value={newKw} onChange={(e) => setNewKw(e.target.value)} />
            <button className="btn-ghost py-1" type="submit">Ajouter</button>
          </form>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <div className="flex rounded-lg border border-line p-0.5">
          {[true, false].map((v) => (
            <button key={String(v)} className={`rounded-md px-3 py-1.5 ${onlyRaises === v ? "bg-panel2 text-text" : "text-muted"}`} onClick={() => setOnlyRaises(v)}>
              {v ? "Levées de fonds" : "Toute l'actualité"}
            </button>
          ))}
        </div>
        <select className="input max-w-[10rem]" value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="">Toutes les zones</option>
          {SCOPES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <input className="input max-w-xs" placeholder="Rechercher" value={search} onChange={(e) => setSearch(e.target.value)} />
        {kws.length > 0 && (
          <label className="flex items-center gap-2 text-muted">
            <input type="checkbox" checked={onlyKeywords} onChange={(e) => setOnlyKeywords(e.target.checked)} /> Seulement mes mots-clés
          </label>
        )}
      </div>

      <div className="card">
        <ul className="divide-y divide-line">
          {items.map((i) => {
            const hits = matchKw(`${i.title} ${i.summary}`);
            return (
              <li key={i.link} className="py-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  <span className="font-medium text-text/80">{i.feed}</span>
                  <span>{i.scope}</span>
                  <span>{i.published ? fmtDateTime(i.published) : "date non indiquée"}</span>
                  {i.amount && <span className="rounded bg-up/15 px-1.5 py-0.5 text-up">Montant cité : {i.amount}</span>}
                  {hits.map((h) => <span key={h} className="rounded bg-accent/15 px-1.5 py-0.5 text-accent">{h}</span>)}
                </div>
                <a className="mt-1 block font-medium hover:underline" href={i.link} target="_blank" rel="noreferrer noopener">{i.title}</a>
                {i.summary && <p className="mt-1 line-clamp-2 text-sm text-muted">{i.summary}</p>}
              </li>
            );
          })}
          {items.length === 0 && <li className="py-6 text-center text-sm text-muted">Aucun article dans cette sélection.</li>}
        </ul>
        <div className="mt-3 space-y-0.5 text-xs text-muted">
          {d.feeds.map((f) => (
            <div key={f.id} className={f.error ? "text-warn" : ""}>
              Source : {f.name} ({f.scope}), {f.count} article(s), {f.fetchedAt ? `données du ${fmtDateTime(f.fetchedAt)}` : "aucune donnée reçue"}
              {f.error ? ` · actualisation impossible (${f.error})` : ""}
            </div>
          ))}
          <div>« Montant cité » reprend le texte de l'article tel quel ; le repérage des levées de fonds est automatique et peut se tromper.</div>
        </div>
      </div>

      <Guide />
    </div>
  );
}

function Guide() {
  return (
    <div className="card space-y-3 text-sm">
      <h2 className="font-medium">Investir dans une startup quand on est particulier</h2>
      <p className="text-muted">Les actions d'une startup non cotée ne s'achètent pas chez Trading 212 ou Bitpanda. Les principales voies d'accès en France :</p>
      <ul className="list-disc space-y-2 pl-5 text-muted">
        <li>
          <span className="text-text">Plateformes de financement participatif en capital (« crowdfunding »).</span> Depuis le règlement européen 2020/1503, elles doivent
          être agréées comme prestataires de services de financement participatif. Avant d'investir, la plateforme te fait passer un test de connaissances et une
          simulation de ta capacité à supporter des pertes, et tu disposes d'un délai de réflexion de 4 jours pour annuler ta souscription.
        </li>
        <li>
          <span className="text-text">Fonds FCPI et FIP.</span> Ils investissent dans des PME non cotées et ouvrent droit à une réduction d'impôt sur le revenu, en
          contrepartie d'un blocage de l'argent pendant plusieurs années (souvent 5 à 10 ans). Les frais sont en général élevés : compare-les dans le document d'informations clés (DIC).
        </li>
        <li>
          <span className="text-text">Investissement direct ou réseau de business angels.</span> Tickets souvent plus élevés, une réduction d'impôt « IR-PME » peut
          s'appliquer sous conditions.
        </li>
        <li>
          <span className="text-text">Sociétés cotées de capital-investissement.</span> Elles détiennent des participations dans des entreprises non cotées et se
          négocient en Bourse comme une action, donc avec plus de liquidité.
        </li>
      </ul>
      <div className="rounded-lg border border-warn/40 p-3 text-muted">
        <div className="text-xs font-medium text-warn">Risques à connaître</div>
        <ul className="mt-1 list-disc space-y-1 pl-4">
          <li>Perte totale possible : une part importante des jeunes entreprises échoue.</li>
          <li>Argent bloqué : il n'existe en général pas de marché pour revendre avant une vente de l'entreprise ou une introduction en Bourse, souvent après de nombreuses années.</li>
          <li>Dilution : chaque nouvelle levée de fonds réduit ta part du capital si tu ne réinvestis pas.</li>
          <li>Pas de dividende en général pendant de longues années.</li>
        </ul>
      </div>
      <p className="text-muted">
        Vérifie toujours qu'une plateforme ou un intermédiaire est autorisé :{" "}
        <a className="underline" href="https://www.amf-france.org/fr/espace-epargnants/proteger-son-epargne/listes-blanches" target="_blank" rel="noreferrer noopener">listes blanches de l'AMF</a>{" "}
        et <a className="underline" href="https://www.esma.europa.eu/databases-and-registers" target="_blank" rel="noreferrer noopener">registres de l'ESMA</a> (régulateur européen).
      </p>
      <p className="text-xs text-muted">Information générale, à jour à la date de publication de cette version ; les règles fiscales évoluent chaque année. Ce n'est pas un conseil personnalisé.</p>
    </div>
  );
}
