import { getJson, ProviderError, sleep } from "./http.js";

/**
 * SEC EDGAR (data.sec.gov) : comptes annuels officiels des sociétés cotées aux États-Unis, gratuits et sans clé.
 * La SEC demande un « User-Agent » qui identifie l'application et, idéalement, une adresse de contact.
 * Limite : 10 requêtes par seconde.
 */
export const SEC_SOURCE = "SEC EDGAR (data.sec.gov), comptes annuels déposés par les entreprises (formulaires 10-K)";

export function secUserAgent(contact: string | null): string {
  return `InvestIntelligence/1.0 ${contact?.trim() || "(application personnelle auto-hebergee)"}`;
}

export interface FramePoint { cik: number; entityName: string; loc: string | null; end: string; val: number; accn: string }

/** Une valeur par entreprise pour un indicateur et une période (ex. Revenues, CY2025). */
export async function secFrame(ua: string, tag: string, period: string): Promise<Map<number, FramePoint>> {
  await sleep(150);
  try {
    const r = await getJson<{ data?: FramePoint[] }>("SEC", `https://data.sec.gov/api/xbrl/frames/us-gaap/${tag}/USD/${period}.json`, { "user-agent": ua }, 90_000);
    return new Map((r.data ?? []).map((p) => [p.cik, p]));
  } catch (e) {
    if (e instanceof ProviderError && e.status === 404) return new Map(); // indicateur absent pour cette période
    if (e instanceof ProviderError && e.status === 403)
      throw new ProviderError("SEC", "accès refusé par la SEC. Elle exige une adresse e-mail de contact valide : vérifie celle indiquée en haut de la page Pépites du marché.", 403);
    throw e;
  }
}

/** Correspondance numéro CIK → ticker boursier. */
export async function secTickers(ua: string): Promise<Map<number, { ticker: string; title: string }>> {
  const r = await getJson<Record<string, { cik_str: number; ticker: string; title: string }>>("SEC", "https://www.sec.gov/files/company_tickers.json", { "user-agent": ua }, 60_000);
  const out = new Map<number, { ticker: string; title: string }>();
  for (const v of Object.values(r)) if (!out.has(v.cik_str)) out.set(v.cik_str, { ticker: v.ticker, title: v.title });
  return out;
}
