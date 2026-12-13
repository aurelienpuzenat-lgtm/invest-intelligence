export interface UpcomingItem { slug: string; title: string; phase: number; text: string }

export const UPCOMING: UpcomingItem[] = [
  { slug: "pepites", title: "Pépites du marché", phase: 2, text: "Détection des petites et moyennes capitalisations prometteuses, notées sur 100 à partir des publications officielles (SEC, AMF)." },
  { slug: "ipo", title: "Futures IPO", phase: 3, text: "Calendrier des introductions en Bourse, avec les statuts confirmée, envisagée ou rumeur." },
  { slug: "startups", title: "Startups prometteuses", phase: 3, text: "Suivi des startups non cotées et des levées de fonds, avec l'accessibilité réelle aux particuliers." },
  { slug: "crypto", title: "Cryptomonnaies", phase: 2, text: "Analyse des projets crypto : TVL, activité des développeurs, tokenomics, signaux de risque." },
  { slug: "opportunites", title: "Opportunités du moment", phase: 2, text: "Scénarios optimiste, central et pessimiste, zones de prix à surveiller et conditions d'invalidation." },
  { slug: "a-eviter", title: "Investissements à éviter", phase: 2, text: "Signaux d'alerte factuels et sourcés : dette, trésorerie, résultats qui se dégradent." },
  { slug: "actualites", title: "Actualités et tendances", phase: 3, text: "Veille d'actualités (RSS, GDELT) et thèmes émergents." },
  { slug: "alertes", title: "Alertes", phase: 4, text: "Alertes immédiates, quotidiennes et hebdomadaires par Telegram et e-mail." },
  { slug: "assistant", title: "Assistant IA", phase: 2, text: "Questions sur ton portefeuille. Gratuit via Groq (données publiques) ou modèle local pour tes données privées." },
];

export default function UpcomingPage({ item }: { item: UpcomingItem }) {
  return (
    <div className="card max-w-2xl">
      <div className="text-xs text-muted">Disponible en phase {item.phase}</div>
      <h1 className="mt-1 text-xl font-semibold">{item.title}</h1>
      <p className="mt-3 text-sm text-muted">{item.text}</p>
      <p className="mt-3 text-sm text-muted">Cette rubrique n'affiche volontairement aucune donnée fictive en attendant d'être connectée à de vraies sources.</p>
    </div>
  );
}
