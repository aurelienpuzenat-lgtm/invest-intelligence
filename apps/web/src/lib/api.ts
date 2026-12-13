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
