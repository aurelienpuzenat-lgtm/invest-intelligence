import { amountMention, isFundraising, parseFeed } from "@ii/core";
import { ProviderError } from "../providers/http.js";
import { cached } from "./market.js";
import { getSetting, setSetting } from "./settings.js";

/** Médias spécialisés publiant un flux RSS public. */
export const STARTUP_FEEDS = [
  { id: "maddyness", name: "Maddyness", scope: "France", url: "https://www.maddyness.com/feed/" },
  { id: "eu-startups", name: "EU-Startups", scope: "Europe", url: "https://www.eu-startups.com/feed/" },
  { id: "techcrunch", name: "TechCrunch (Venture)", scope: "Monde", url: "https://techcrunch.com/category/venture/feed/" },
] as const;

const TTL = 60 * 60_000;

async function fetchText(name: string, url: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { accept: "application/rss+xml, application/xml, text/xml", "user-agent": "InvestIntelligence/0.7 (lecteur RSS personnel)" },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    throw new ProviderError(name, `injoignable (${(e as Error).message})`);
  }
  if (!res.ok) throw new ProviderError(name, `erreur HTTP ${res.status}`, res.status);
  return res.text();
}

export interface StartupNews {
  feed: string;
  scope: string;
  title: string;
  link: string;
  published: string | null;
  summary: string;
  fundraising: boolean;
  amount: string | null;
}

export async function startupsOverview(userId: number) {
  const keywords = await getSetting<string[]>(userId, "startup_keywords", []);
  const feeds = await Promise.all(
    STARTUP_FEEDS.map(async (f) => {
      try {
        const c = await cached(`rss:${f.id}`, TTL, async () => parseFeed(await fetchText(f.name, f.url)).slice(0, 50), `${f.name} (${new URL(f.url).hostname})`);
        return { id: f.id, name: f.name, scope: f.scope, url: f.url, fetchedAt: c.fetchedAt, stale: c.stale, error: c.error, items: c.data };
      } catch (e) {
        return { id: f.id, name: f.name, scope: f.scope, url: f.url, fetchedAt: null, stale: true, error: (e as Error).message, items: [] };
      }
    }),
  );
  const items: StartupNews[] = feeds.flatMap((f) =>
    f.items.map((i) => {
      const text = `${i.title} ${i.summary}`;
      return { feed: f.name, scope: f.scope, title: i.title, link: i.link, published: i.published, summary: i.summary, fundraising: isFundraising(text), amount: amountMention(text) };
    }),
  );
  items.sort((a, b) => (b.published ?? "").localeCompare(a.published ?? ""));
  return {
    keywords,
    feeds: feeds.map(({ items: _i, ...rest }) => ({ ...rest, count: _i.length })),
    items,
  };
}

export async function setStartupKeywords(userId: number, keywords: string[]) {
  const clean = [...new Set(keywords.map((k) => k.trim()).filter((k) => k.length >= 2 && k.length <= 40))].slice(0, 30);
  await setSetting(userId, "startup_keywords", clean);
  return clean;
}
