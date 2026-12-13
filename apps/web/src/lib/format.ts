const eur = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 });
const eur0 = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const pct = new Intl.NumberFormat("fr-FR", { style: "percent", maximumFractionDigits: 2, signDisplay: "exceptZero" });
const pct0 = new Intl.NumberFormat("fr-FR", { style: "percent", maximumFractionDigits: 1 });
const qty = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 8 });

export const fmtEur = (n: number | null | undefined, round = false) => (n === null || n === undefined ? "Non disponible" : (round ? eur0 : eur).format(n));
export const fmtSigned = (n: number) => `${n > 0 ? "+" : ""}${eur.format(n)}`;
export const fmtPct = (n: number | null | undefined) => (n === null || n === undefined ? "–" : pct.format(n));
export const fmtWeight = (n: number) => pct0.format(n);
export const fmtQty = (n: number) => qty.format(n);
export const fmtDate = (s: string | Date | null | undefined) =>
  s ? new Date(s).toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric" }) : "jamais";
export const fmtDateTime = (s: string | Date | null | undefined) =>
  s ? new Date(s).toLocaleString("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "jamais";
export const tone = (n: number | null | undefined) => (n === null || n === undefined || n === 0 ? "text-muted" : n > 0 ? "text-up" : "text-down");

export const PERIOD_LABELS: Record<string, string> = {
  "1D": "24 h", "7D": "7 j", "1M": "1 mois", "3M": "3 mois", "6M": "6 mois", "1Y": "1 an", "3Y": "3 ans", ALL: "Origine",
};
export const PLATFORM_LABELS: Record<string, string> = { trading212: "Trading 212", bitpanda: "Bitpanda" };
export const CLASS_LABELS: Record<string, string> = {
  stock: "Action", etf: "ETF", crypto: "Crypto", metal: "Métal", commodity: "Matière première", fund: "Fonds/indice", other: "Autre",
};
