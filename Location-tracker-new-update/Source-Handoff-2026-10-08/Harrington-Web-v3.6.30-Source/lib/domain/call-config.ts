import { createHmac } from "node:crypto";
import { lookup } from "node:dns/promises";

export type IceServer = {
  urls: string[];
  username?: string;
  credential?: string;
};

type CallConfig = ReturnType<typeof createCallConfig> & { relayProvider?: "coturn" | "cloudflare" };

const list = (value: string | undefined): string[] =>
  String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 8);

let relayHealthCache: { key: string; expiresAt: number; value: { configured: boolean; dnsReady: boolean; hosts: string[]; provider: "none" | "coturn" | "cloudflare" } } | null = null;
const managedCredentialCache = new Map<string, { expiresAt: number; value: CallConfig }>();

const usable = (value: string) => Boolean(value && !/^(?:replace|your[_-])/i.test(value));

function relayHost(url: string) {
  const authority = url.replace(/^[a-z][a-z\d+.-]*:/i, "").replace(/^\/\//, "").split(/[/?#]/, 1)[0] || "";
  if (authority.startsWith("[")) return authority.slice(1, authority.indexOf("]"));
  return authority.split(":", 1)[0] || "";
}

export async function inspectCallRelay(now = Date.now()) {
  const turnUrls = list(process.env.WEBRTC_TURN_URLS);
  const secret = process.env.WEBRTC_TURN_SHARED_SECRET?.trim() || "";
  const cloudflareKeyId = process.env.WEBRTC_CLOUDFLARE_TURN_KEY_ID?.trim() || "";
  const cloudflareToken = process.env.WEBRTC_CLOUDFLARE_TURN_API_TOKEN?.trim() || "";
  const managed = usable(cloudflareKeyId) && usable(cloudflareToken);
  const usableSecret = usable(secret);
  const cacheKey = `${turnUrls.join(",")}|${usableSecret}|${managed}`;
  if (relayHealthCache?.key === cacheKey && relayHealthCache.expiresAt > now) return relayHealthCache.value;
  const hosts = managed ? ["turn.cloudflare.com"] : [...new Set(turnUrls.map(relayHost).filter(Boolean))];
  const configured = managed || (hosts.length > 0 && usableSecret);
  const dnsReady = configured && (await Promise.all(hosts.map((host) => lookup(host).then(() => true).catch(() => false)))).every(Boolean);
  const value = { configured, dnsReady, hosts, provider: managed ? "cloudflare" as const : configured ? "coturn" as const : "none" as const };
  relayHealthCache = { key: cacheKey, expiresAt: now + 60_000, value };
  return value;
}

export function createCallConfig(userId: string, now = Date.now()) {
  const stunUrls = list(process.env.WEBRTC_STUN_URLS);
  const turnUrls = list(process.env.WEBRTC_TURN_URLS);
  const rawTurnSecret = process.env.WEBRTC_TURN_SHARED_SECRET?.trim() || "";
  const turnSecret = /^(?:replace|your[_-])/i.test(rawTurnSecret) ? "" : rawTurnSecret;
  const iceServers: IceServer[] = [];
  if (stunUrls.length) iceServers.push({ urls: stunUrls });
  if (turnUrls.length && turnSecret) {
    const expiresAt = Math.floor(now / 1000) + 60 * 60;
    const username = `${expiresAt}:${userId}`;
    const credential = createHmac("sha1", turnSecret).update(username).digest("base64");
    iceServers.push({ urls: turnUrls, username, credential });
  }
  return {
    iceServers,
    relayReady: turnUrls.length > 0 && Boolean(turnSecret),
    maxParticipants: 6,
    ringTimeoutSeconds: 45,
    mediaSecurity: "DTLS-SRTP",
  };
}

export async function createResolvedCallConfig(userId: string, now = Date.now(), request: typeof fetch = fetch): Promise<CallConfig> {
  const keyId = process.env.WEBRTC_CLOUDFLARE_TURN_KEY_ID?.trim() || "";
  const apiToken = process.env.WEBRTC_CLOUDFLARE_TURN_API_TOKEN?.trim() || "";
  if (!usable(keyId) || !usable(apiToken)) {
    const config = createCallConfig(userId, now);
    return { ...config, relayProvider: config.relayReady ? "coturn" : undefined };
  }

  const cached = managedCredentialCache.get(userId);
  if (cached && cached.expiresAt > now) return cached.value;
  const rawTtl = Number(process.env.WEBRTC_CLOUDFLARE_TURN_TTL_SECONDS || 3600);
  const ttl = Number.isInteger(rawTtl) ? Math.min(86_400, Math.max(600, rawTtl)) : 3600;
  const response = await request(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ttl }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`Managed TURN credential service returned ${response.status}.`);
  const payload = await response.json() as { iceServers?: Array<{ urls?: unknown; username?: unknown; credential?: unknown }> };
  const iceServers = (payload.iceServers || []).flatMap((server): IceServer[] => {
    const urls = (Array.isArray(server.urls) ? server.urls : [server.urls])
      .filter((url): url is string => typeof url === "string" && /^(?:stun|turn|turns):/i.test(url))
      .filter((url) => !/:53(?:\?|$)/.test(url))
      .slice(0, 8);
    if (!urls.length) return [];
    const username = typeof server.username === "string" ? server.username : undefined;
    const credential = typeof server.credential === "string" ? server.credential : undefined;
    return [{ urls, ...(username && credential ? { username, credential } : {}) }];
  });
  const relayReady = iceServers.some((server) => server.urls.some((url) => /^turns?:/i.test(url)) && Boolean(server.username && server.credential));
  if (!relayReady) throw new Error("Managed TURN credential service returned no authenticated relay.");
  const value: CallConfig = {
    iceServers,
    relayReady: true,
    relayProvider: "cloudflare",
    maxParticipants: 6,
    ringTimeoutSeconds: 45,
    mediaSecurity: "DTLS-SRTP",
  };
  managedCredentialCache.set(userId, { expiresAt: now + Math.min(5 * 60_000, (ttl - 60) * 1000), value });
  return value;
}
