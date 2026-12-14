export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
    headers: init.body !== undefined ? { "content-type": "application/json" } : {},
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    credentials: "same-origin",
  });
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string } | null)?.error ?? `Erreur ${res.status}`);
  return data as T;
}

export type Period = "1D" | "7D" | "1M" | "3M" | "6M" | "1Y" | "3Y" | "ALL";

export interface PeriodPerf {
  period: Period;
  from: string;
  to: string;
  startValue: number;
  endValue: number;
  netFlows: number;
  pnl: number;
  twr: number | null;
  estimated: boolean;
}

export interface Position {
  instrumentId: number;
  name: string;
  symbol: string | null;
  isin: string | null;
  assetClass: string;
  quantity: number;
  costBasis: number;
  avgPrice: number;
  price: number;
  value: number;
  unrealizedPnl: number;
  unrealizedPct: number | null;
  realizedPnl: number;
  dividends: number;
  weight: number;
  priceEstimated: boolean;
  priceSource: { provider: string; day: string; live: boolean } | null;
  priceStatus: string | null;
  priceProvider: string | null;
  priceSymbol: string | null;
  country: string | null;
  sector: string | null;
}

export interface Slice { label: string; value: number; weight: number }

export interface Dashboard {
  asOf: string;
  empty: boolean;
  totals: {
    value: number; costBasis: number; unrealizedPnl: number; unrealizedPct: number | null; realizedPnl: number;
    dividends: number; interest: number; fees: number; deposits: number; withdrawals: number; totalGain: number;
  };
  periods: PeriodPerf[];
  positions: Position[];
  allocation: { platform: Slice[]; assetClass: Slice[]; country: Slice[]; sector: Slice[] };
  best: Position[];
  worst: Position[];
  dividendsByYear: Array<{ year: string; amount: number }>;
  warnings: string[];
  dataQuality: {
    estimatedPositions: string[];
    missingFx: string[];
    accounts: Array<{ id: number; platform: string; name: string; hasKey: boolean; lastSyncAt: string | null; lastSyncStatus: string | null }>;
    jobs: Array<{ job: string; started_at: string; status: string; message: string | null }>;
  };
}

export interface HistoryResponse {
  period: Period;
  performance: PeriodPerf | null;
  points: Array<{ date: string; value: number; invested: number; flow: number; estimated: boolean }>;
}

export interface Account {
  id: number;
  platform: "trading212" | "bitpanda";
  name: string;
  currency: string;
  apiKey: string | null;
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
  txCount: number;
}

export interface Profile {
  horizon: "court" | "moyen" | "long";
  risk: "prudent" | "equilibre" | "dynamique";
  capital: number | null;
  maxLinePct: number;
  maxSectorPct: number;
  maxCryptoPct: number;
  maxSpeculativePct: number;
}

export interface CoinRow {
  id: string; symbol: string; name: string; image: string | null; rank: number | null; price: number | null;
  marketCap: number | null; volume24h: number | null; change1h: number | null; change24h: number | null; change7d: number | null;
  change30d: number | null; change1y: number | null; ath: number | null; athChangePct: number | null; athDate: string | null;
  circulatingSupply: number | null; maxSupply: number | null; sparkline: number[]; lastUpdated: string | null; held: boolean;
}

interface Fresh { fetchedAt: string | null; stale: boolean; error: string | null }

export interface CryptoOverview {
  source: string;
  hasKey: boolean;
  markets: Fresh & { coins: CoinRow[] };
  global: Fresh & {
    data: { totalMarketCapEur: number | null; totalVolumeEur: number | null; marketCapChange24h: number | null; btcDominance: number | null; ethDominance: number | null; activeCryptos: number | null } | null;
  };
  trending: Fresh & { coins: Array<{ id: string; symbol: string; name: string; rank: number | null; thumb: string | null; change24h: number | null }> };
}

export interface AlertConfig {
  enabled: boolean; hideAmounts: boolean;
  portfolioMovePct: number; positionMovePct: number; concentration: boolean; jobErrors: boolean; dailySummary: boolean; dailySummaryHour: number;
  marketMoves: boolean; indexMovePct: number; sectorMovePct: number; cryptoMovePct: number; priceZones: boolean; newPepites: boolean; ipoSoon: boolean;
}

export interface AlertsResponse {
  config: AlertConfig;
  lastSeen: string | null;
  events: Array<{ id: number; rule: string; title: string; message: string; created_at: string }>;
}

export interface Criterion {
  id: string; group: string; label: string; weight: number; value: number | null; unit: "%" | "x" | ""; score: number | null; rule: string; field: string | null;
}
export interface StockScore {
  score: number | null; coverage: number; band: "solide" | "mitige" | "fragile" | "insuffisant";
  groups: Array<{ group: string; weight: number; score: number | null; available: number }>;
  criteria: Criterion[];
}
export interface FinnhubProfile { name?: string; ticker?: string; country?: string; currency?: string; exchange?: string; finnhubIndustry?: string; marketCapitalization?: number; weburl?: string }
export interface AnalysisRow {
  symbol: string | null; name: string; held: boolean; weight: number | null; instrumentId: number | null; watchId: number | null; isin: string | null;
  symbolGuessed: boolean; profile: FinnhubProfile | null; result: StockScore | null; fetchedAt: string | null; status: "ok" | "pending" | "no-symbol" | "no-data";
  reason?: string;
}
export interface AnalysisOverview {
  source: string; hasKey: boolean; refreshing: boolean; lastRefresh: { at: string; message: string } | null; rows: AnalysisRow[];
  skipped: { etf: number; crypto: number; other: number }; heldCount: number;
}
export interface AnalysisDetail {
  symbol: string; source: string; fetchedAt: string | null; stale: boolean; error: string | null; profile: FinnhubProfile; result: StockScore;
  facts: { marketCap: number | null; high52: number | null; low52: number | null; dividendYield: number | null };
}

export interface IpoRow {
  date: string | null; name: string; symbol: string | null; exchange: string | null;
  status: "expected" | "priced" | "filed" | "withdrawn" | "other";
  priceLow: number | null; priceHigh: number | null; shares: number | null; totalValue: number | null; source?: string;
}
export interface IpoScore { score: number | null; coverage: number; band: "solide" | "mitige" | "fragile" | "insuffisant"; criteria: Criterion[]; warnings: string[]; strengths: string[] }
export interface IpoAccounts { fiscalEnd: string | null; currency: string | null; revenue: number | null; revenuePrev: number | null; netIncome: number | null; operatingCashFlow: number | null; assets: number | null; equity: number | null; cash: number | null }
export interface IpoAnalysis {
  key: string; name: string; cik: string | null; filingsUrl: string | null; accounts: IpoAccounts | null; result: IpoScore;
  sinceIpo: { ipoPrice: number; lastClose: number; lastDay: string; changePct: number; source: string } | null; note: string | null;
}
export interface IpoAnalysisState {
  running: boolean; fetchedAt: string | null; source: string; items: IpoAnalysis[];
  lastRun: { startedAt: string; finishedAt: string | null; status: "ok" | "error" | "running"; message: string | null } | null;
}
export interface IpoTrace { at: string; provider: string; url: string; ok: boolean; ms: number; detail: string }
export interface IpoSourceStatus { name: string; used: boolean; count: number; fetchedAt: string | null; stale: boolean; error: string | null; note: string | null }
export interface IpoResponse {
  hasKey: boolean; source: string; fetchedAt: string | null; stale: boolean; error: string | null; from: string | null; to: string | null; rows: IpoRow[]; sources?: IpoSourceStatus[]; hasSecContact?: boolean; accountEmail?: string | null; trace?: IpoTrace[]; analysis?: IpoAnalysisState;
}

export interface Flag { id: string; severity: "eleve" | "moyen"; title: string; detail: string; value: number; threshold: string; field: string }
export interface FlagRow {
  kind: "stock" | "crypto"; name: string; symbol: string | null; held: boolean; weight: number | null; flags: Flag[];
  status: "ok" | "pending" | "no-data"; reason: string | null; source: string; fetchedAt: string | null;
}
export interface FlagsResponse { hasKey: boolean; refreshing: boolean; stocks: FlagRow[]; cryptos: FlagRow[]; cryptoError: string | null; pendingStocks: number }

export interface NewsItem { id: string; headline: string; summary: string; source: string; url: string; datetime: string; related: string | null }
interface NewsFeed { items: NewsItem[]; fetchedAt: string | null; stale: boolean; error: string | null }
export interface NewsResponse {
  hasKey: boolean; refreshing: boolean; needsRefresh: boolean; source: string;
  companies: Array<{ symbol: string; name: string; held: boolean; items: NewsItem[]; fetchedAt: string | null }>;
  market: NewsFeed | null; crypto: NewsFeed | null;
}

export interface StartupNews { feed: string; scope: string; title: string; link: string; published: string | null; summary: string; fundraising: boolean; amount: string | null }
export interface StartupsResponse {
  keywords: string[];
  feeds: Array<{ id: string; name: string; scope: string; url: string; fetchedAt: string | null; stale: boolean; error: string | null; count: number }>;
  items: StartupNews[];
}
