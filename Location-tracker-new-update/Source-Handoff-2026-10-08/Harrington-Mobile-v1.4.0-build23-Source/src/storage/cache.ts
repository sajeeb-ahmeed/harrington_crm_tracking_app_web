import { database } from "./database";

export function readCache<T>(key: string): T | null {
  const row = database.getFirstSync<{ value_json: string }>("SELECT value_json FROM app_cache WHERE cache_key = ?", key);
  if (!row) return null;
  try { return JSON.parse(row.value_json) as T; } catch { return null; }
}

export function writeCache(key: string, value: unknown) {
  database.runSync(
    "INSERT OR REPLACE INTO app_cache (cache_key, value_json, updated_at) VALUES (?, ?, ?)",
    key,
    JSON.stringify(value),
    new Date().toISOString(),
  );
}
