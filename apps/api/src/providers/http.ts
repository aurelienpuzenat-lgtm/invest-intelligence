export class ProviderError extends Error {
  constructor(public provider: string, message: string, public status?: number) {
    super(`[${provider}] ${message}`);
  }
}

export async function getJson<T>(provider: string, url: string, headers: Record<string, string> = {}, timeoutMs = 20_000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new ProviderError(provider, `injoignable (${(e as Error).message})`);
  }
  if (res.status === 429) throw new ProviderError(provider, "quota dépassé, nouvel essai plus tard", 429);
  if (res.status === 401 || res.status === 403) throw new ProviderError(provider, "clé API refusée ou permissions insuffisantes", res.status);
  if (!res.ok) throw new ProviderError(provider, `erreur HTTP ${res.status}`, res.status);
  return (await res.json()) as T;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
