/** Lecture minimale de flux RSS 2.0 / Atom (sans dépendance), et repérage des annonces de levée de fonds. */

export interface FeedItem {
  title: string;
  link: string;
  published: string | null;
  summary: string;
}

const decode = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;|&#8217;|&rsquo;/g, "'")
    .replace(/&#8230;|&hellip;/g, "…")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

function tag(block: string, name: string): string | null {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(block);
  return m ? m[1]! : null;
}

export function parseFeed(xml: string): FeedItem[] {
  const items: FeedItem[] = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) ?? [];
  for (const b of blocks) {
    const title = decode(tag(b, "title") ?? "");
    let link = decode(tag(b, "link") ?? "");
    if (!link) link = /<link[^>]*href="([^"]+)"/i.exec(b)?.[1] ?? "";
    const dateRaw = tag(b, "pubDate") ?? tag(b, "published") ?? tag(b, "updated") ?? tag(b, "dc:date");
    const d = dateRaw ? new Date(decode(dateRaw)) : null;
    const summary = decode(tag(b, "description") ?? tag(b, "summary") ?? tag(b, "content") ?? "").slice(0, 500);
    if (!title || !/^https?:\/\//.test(link)) continue;
    items.push({ title, link, published: d && !Number.isNaN(d.getTime()) ? d.toISOString() : null, summary });
  }
  return items;
}

const FUNDRAISING =
  /(l[èe]ve |lev[ée]e de fonds|lev[ée]e|tour de table|s[ée]rie [a-f]\b|\braises?\b|\braised\b|\braising\b|funding round|seed round|pre-seed|series [a-f]\b|secures? [$€£]|closes? [$€£])/i;

export function isFundraising(text: string): boolean {
  return FUNDRAISING.test(text);
}

/** Montant tel qu'écrit dans l'article (non recalculé), ex. « 12 millions d'euros », « $50M ». */
export function amountMention(text: string): string | null {
  const re = [
    /\d+(?:[.,]\d+)?\s*(?:millions?|milliards?|Md|M|k)\s*(?:d'euros|d’euros|de dollars|€|euros|dollars|EUR|USD|\$)/i,
    /[€$£]\s?\d+(?:[.,]\d+)?\s*(?:million|billion|bn|M|B|k)\b/i,
    /\d+(?:[.,]\d+)?\s*(?:million|billion)\s*(?:euros?|dollars?|pounds?)/i,
  ];
  for (const r of re) {
    const m = r.exec(text);
    if (m) return m[0].trim();
  }
  return null;
}
