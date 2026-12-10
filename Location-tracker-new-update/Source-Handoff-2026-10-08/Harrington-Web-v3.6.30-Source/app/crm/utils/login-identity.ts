export async function signInIdentityKey(email: unknown): Promise<string | null> {
  if (typeof email !== "string" || !globalThis.crypto?.subtle) return null;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  try {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

export function loginErrorWithRetry(response: Response, message: string): string {
  if (response.status !== 429) return message;
  const header = response.headers.get("retry-after")?.trim() || "";
  const numeric = Number(header);
  const seconds = Number.isFinite(numeric)
    ? Math.max(1, Math.ceil(numeric))
    : Math.max(1, Math.ceil((Date.parse(header) - Date.now()) / 1000));
  if (!Number.isFinite(seconds)) return message;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  const wait = [minutes ? `${minutes} minute${minutes === 1 ? "" : "s"}` : "", remainder ? `${remainder} second${remainder === 1 ? "" : "s"}` : ""].filter(Boolean).join(" ");
  return `${message.replace(/\s*Try again later\.?\s*$/i, "").trim()} Try again in ${wait}.`;
}
