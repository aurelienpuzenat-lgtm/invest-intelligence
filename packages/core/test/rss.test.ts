import { describe, expect, it } from "vitest";
import { amountMention, isFundraising, parseFeed } from "../src/news/rss.js";

const RSS = `<?xml version="1.0"?><rss><channel>
<item><title><![CDATA[La fintech Alpha lève 12 millions d'euros]]></title><link>https://ex.fr/a</link><pubDate>Fri, 12 Dec 2026 08:00:00 +0000</pubDate><description><![CDATA[<p>Alpha boucle un tour de table &amp; recrute.</p>]]></description></item>
<item><title>Beta raises $50M Series B</title><link>https://ex.com/b</link><pubDate>Thu, 11 Dec 2026 10:00:00 GMT</pubDate><description>Beta secures funding</description></item>
<item><title>Conseils pour recruter</title><link>https://ex.fr/c</link></item>
<item><title>Sans lien</title></item>
</channel></rss>`;

describe("flux RSS", () => {
  it("lit titres, liens, dates et résumés (CDATA, entités, HTML)", () => {
    const items = parseFeed(RSS);
    expect(items).toHaveLength(3);
    expect(items[0]!.title).toBe("La fintech Alpha lève 12 millions d'euros");
    expect(items[0]!.summary).toBe("Alpha boucle un tour de table & recrute.");
    expect(items[0]!.published).toBe("2026-12-12T08:00:00.000Z");
    expect(items[2]!.published).toBeNull();
  });
  it("lit un flux Atom", () => {
    const atom = `<feed><entry><title>Gamma raises €8M</title><link href="https://ex.eu/g"/><updated>2026-12-10T09:00:00Z</updated><summary>seed</summary></entry></feed>`;
    expect(parseFeed(atom)[0]).toMatchObject({ title: "Gamma raises €8M", link: "https://ex.eu/g" });
  });
  it("repère les levées de fonds et le montant cité", () => {
    const [a, b, c] = parseFeed(RSS);
    expect(isFundraising(a!.title)).toBe(true);
    expect(isFundraising(b!.title)).toBe(true);
    expect(isFundraising(c!.title)).toBe(false);
    expect(amountMention(a!.title)).toBe("12 millions d'euros");
    expect(amountMention(b!.title)).toBe("$50M");
    expect(amountMention("Delta raises €8.5 million")).toBe("€8.5 million");
    expect(amountMention("pas de montant")).toBeNull();
  });
});
