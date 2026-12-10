// Pre-launch / post-deploy check, run from any computer with Node 20+:
//   node deploy/vps/preflight.mjs crm.example.com
// Read-only: it makes a few GET requests and one unauthenticated socket
// handshake. Prints PASS / WARN / FAIL per item.
import dns from "node:dns/promises";
import tls from "node:tls";
import { X509Certificate } from "node:crypto";

const host = (process.argv[2] || "").replace(/^https?:\/\//, "").replace(/\/.*$/, "");
if (!host) { console.error("Usage: node preflight.mjs <domain>"); process.exit(2); }
const results = [];
const report = (status, name, detail) => { results.push(status); console.log(`${status.padEnd(4)}  ${name}${detail ? ` — ${detail}` : ""}`); };
const timed = async (work) => { const t = performance.now(); const value = await work(); return [value, Math.round(performance.now() - t)]; };

// 1. DNS
const viaSystem = async (family) => (await dns.lookup(host, { all: true, family }).catch(() => [])).map((entry) => entry.address);
const a = (await dns.resolve4(host).catch(() => [])).length ? await dns.resolve4(host) : await viaSystem(4);
const aaaa = (await dns.resolve6(host).catch(() => [])).length ? await dns.resolve6(host) : await viaSystem(6);
if (a.length) report("PASS", "DNS A (IPv4)", a.join(", "));
else report("FAIL", "DNS A (IPv4)", "no A record");
if (aaaa.length) report("INFO", "DNS AAAA (IPv6)", `${aaaa.join(", ")} — IPv6-first mobile networks will use this; it must work (checked below)`);
else report("PASS", "DNS AAAA (IPv6)", "none (phones use IPv4)");

// 2. TLS on every address, verified with Node's Mozilla roots
async function tlsCheck(address, family) {
  return new Promise((resolve) => {
    const socket = tls.connect({ host: address, port: 443, servername: host, timeout: 10_000, ALPNProtocols: ["h2", "http/1.1"] }, () => {
      const peer = socket.getPeerCertificate(true);
      const chain = []; let cursor = peer; const seen = new Set();
      while (cursor && !seen.has(cursor.fingerprint256)) { seen.add(cursor.fingerprint256); chain.push(cursor); cursor = cursor.issuerCertificate; }
      const leaf = new X509Certificate(peer.raw);
      const days = Math.round((new Date(leaf.validTo).getTime() - Date.now()) / 86_400_000);
      resolve({ ok: socket.authorized, error: socket.authorizationError, protocol: socket.getProtocol(), alpn: socket.alpnProtocol, issuer: peer.issuer?.O || peer.issuer?.CN, days, chainLength: chain.length, family });
      socket.end();
    });
    socket.on("error", (error) => resolve({ ok: false, error: error.message, family }));
    socket.on("timeout", () => { socket.destroy(); resolve({ ok: false, error: "timeout", family }); });
  });
}
for (const [address, family] of [...a.map((x) => [x, "IPv4"]), ...aaaa.map((x) => [x, "IPv6"])]) {
  const r = await tlsCheck(address, family);
  if (!r.ok) { report("FAIL", `HTTPS over ${family} ${address}`, r.error); continue; }
  report("PASS", `HTTPS over ${family} ${address}`, `${r.protocol}, ${r.alpn || "http/1.1"}, issuer ${r.issuer}, chain ${r.chainLength} certs`);
  if (r.days < 20) report("WARN", "Certificate expiry", `${r.days} days left — check certbot renewal`);
  else report("PASS", "Certificate expiry", `${r.days} days left`);
  if (/Let's Encrypt/i.test(r.issuer || "")) report("INFO", "Android 7.0 phones", "Let's Encrypt is trusted by app builds that include the ISRG roots (network_security_config); older app builds on Android 7.0 cannot connect");
}

// 3. HTTP -> HTTPS
try {
  const r = await fetch(`http://${host}/api/health`, { redirect: "manual" });
  if ([301, 302, 307, 308].includes(r.status) && String(r.headers.get("location")).startsWith("https://")) report("PASS", "HTTP redirects to HTTPS", `${r.status}`);
  else report("WARN", "HTTP redirects to HTTPS", `status ${r.status}`);
} catch (error) { report("WARN", "HTTP port 80", error.message); }

// 4. API health, latency, clock
const [health, healthMs] = await timed(() => fetch(`https://${host}/api/health`).then(async (r) => ({ status: r.status, date: r.headers.get("date"), body: await r.json().catch(() => null), server: r.headers.get("server") })).catch((e) => ({ error: e.message })));
if (health.error || health.status !== 200 || !health.body?.ok) report("FAIL", "API /api/health", health.error || `status ${health.status} ${JSON.stringify(health.body)}`);
else report("PASS", "API /api/health", `${healthMs} ms, version ${health.body.version}, server ${health.server || "?"}`);
const [, warmMs] = await timed(() => fetch(`https://${host}/api/health`).then((r) => r.arrayBuffer()).catch(() => null));
if (warmMs > 2000) report("WARN", "Response time", `${warmMs} ms (slow; check server load)`);
else report("PASS", "Response time", `${warmMs} ms`);
if (health.date) {
  const skew = Math.abs(Date.now() - new Date(health.date).getTime()) / 1000;
  if (skew > 30) report("WARN", "Server clock", `${Math.round(skew)} s off this computer — check chrony/NTP`);
  else report("PASS", "Server clock", `${Math.round(skew)} s difference`);
}

// 5. Rate limiting sees the real client IP (one bucket per phone/network, not one for everyone)
const rl = await fetch(`https://${host}/api/realtime-health`).then((r) => r.headers.get("ratelimit-policy")).catch(() => null);
if (rl) report("PASS", "Rate limiting active", rl);
else report("WARN", "Rate limiting header", "missing");

// 6. Realtime WebSocket through the proxy
try {
  const { io } = await import("socket.io-client");
  const outcome = await new Promise((resolve) => {
    const socket = io(`https://${host}`, { path: "/socket.io", transports: ["websocket"], timeout: 10_000, reconnection: false, auth: { token: "preflight-invalid" } });
    socket.on("connect", () => { socket.close(); resolve("connected"); });
    socket.on("connect_error", (error) => { socket.close(); resolve(error.message); });
  });
  // An authentication refusal proves the WebSocket upgrade reached the app.
  if (/Authentication (failed|required)|connected/i.test(outcome)) report("PASS", "WebSocket (admin live map)", "upgrade reaches the app through the proxy");
  else report("FAIL", "WebSocket (admin live map)", `${outcome} — check the /socket.io/ block in Nginx`);
} catch {
  report("INFO", "WebSocket check", "skipped (run inside the web source folder so socket.io-client is available)");
}

const fails = results.filter((s) => s === "FAIL").length;
const warns = results.filter((s) => s === "WARN").length;
console.log(`\n${fails ? "NOT READY" : warns ? "READY WITH WARNINGS" : "READY"}: ${fails} fail, ${warns} warn`);
process.exit(fails ? 1 : 0);
