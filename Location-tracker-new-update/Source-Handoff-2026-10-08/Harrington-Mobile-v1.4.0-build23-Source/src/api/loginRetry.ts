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
