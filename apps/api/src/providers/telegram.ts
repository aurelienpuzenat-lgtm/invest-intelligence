import { ProviderError } from "./http.js";

const API = "https://api.telegram.org";

async function call<T>(token: string, method: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API}/bot${token}/${method}`, {
      method: body ? "POST" : "GET",
      headers: body ? { "content-type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new ProviderError("Telegram", `injoignable (${(e as Error).message})`);
  }
  const j = (await res.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string } | null;
  if (!res.ok || !j?.ok) {
    if (res.status === 401 || res.status === 404) throw new ProviderError("Telegram", "jeton du bot invalide", res.status);
    throw new ProviderError("Telegram", j?.description ?? `erreur HTTP ${res.status}`, res.status);
  }
  return j.result as T;
}

export async function telegramGetMe(token: string): Promise<{ username: string }> {
  return call<{ username: string }>(token, "getMe");
}

/** Dernière conversation privée ayant écrit au bot (pour récupérer le chat_id sans le chercher à la main). */
export async function telegramFindChat(token: string): Promise<{ id: number; name: string } | null> {
  const updates = await call<Array<{ message?: { chat?: { id: number; type: string; first_name?: string; username?: string } } }>>(token, "getUpdates");
  for (let i = updates.length - 1; i >= 0; i--) {
    const chat = updates[i]?.message?.chat;
    if (chat && chat.type === "private") return { id: chat.id, name: chat.first_name ?? chat.username ?? String(chat.id) };
  }
  return null;
}

export async function telegramSend(token: string, chatId: string | number, text: string): Promise<void> {
  await call(token, "sendMessage", { chat_id: chatId, text: text.slice(0, 4000), disable_web_page_preview: true });
}
