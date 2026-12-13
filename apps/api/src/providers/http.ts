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
  if (!res.ok) {
    const detail = await errorDetail(res);
    if (res.status === 401 || res.status === 403)
      throw new ProviderError(provider, `clé API refusée ou permissions insuffisantes${detail}`, res.status);
    throw new ProviderError(provider, `erreur HTTP ${res.status}${detail}`, res.status);
  }
  return (await res.json()) as T;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Code ou message d'erreur renvoyé par le fournisseur (jamais la clé). */
async function errorDetail(res: Response): Promise<string> {
  try {
    const text = (await res.text()).slice(0, 500);
    let msg = text;
    try {
      const j = JSON.parse(text) as Record<string, unknown>;
      const e = j.error as Record<string, unknown> | string | undefined;
      msg = String((typeof e === "object" && e ? (e.code ?? e.message) : e) ?? j.message ?? j.code ?? text);
    } catch { /* texte brut */ }
    msg = msg.replace(/\s+/g, " ").trim().slice(0, 160);
    return msg ? ` (${msg})` : "";
  } catch {
    return "";
  }
}
