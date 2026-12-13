/** Pays d'émission déduit du préfixe ISIN (ce n'est pas l'exposition économique réelle). */
const NAMES: Record<string, string> = {
  US: "États-Unis", FR: "France", DE: "Allemagne", NL: "Pays-Bas", GB: "Royaume-Uni", IE: "Irlande", LU: "Luxembourg",
  CH: "Suisse", BE: "Belgique", ES: "Espagne", IT: "Italie", SE: "Suède", DK: "Danemark", FI: "Finlande", NO: "Norvège",
  CA: "Canada", JP: "Japon", CN: "Chine", HK: "Hong Kong", KY: "Îles Caïmans", JE: "Jersey", BM: "Bermudes", AU: "Australie",
  PT: "Portugal", AT: "Autriche", IL: "Israël", TW: "Taïwan", KR: "Corée du Sud", IN: "Inde", BR: "Brésil", SG: "Singapour",
};

export function countryFromIsin(isin: string | null | undefined): string | null {
  if (!isin || isin.length < 2) return null;
  const code = isin.slice(0, 2).toUpperCase();
  return NAMES[code] ?? code;
}
