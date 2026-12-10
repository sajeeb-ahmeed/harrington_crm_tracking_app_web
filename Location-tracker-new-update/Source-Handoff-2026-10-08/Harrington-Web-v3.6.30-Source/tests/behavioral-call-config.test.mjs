import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { createCallConfig, createResolvedCallConfig, inspectCallRelay } from "../lib/domain/call-config.ts";

test("call configuration issues expiring coturn REST credentials without exposing its secret", () => {
  const previous = {
    stun: process.env.WEBRTC_STUN_URLS,
    turn: process.env.WEBRTC_TURN_URLS,
    secret: process.env.WEBRTC_TURN_SHARED_SECRET,
  };
  try {
    process.env.WEBRTC_STUN_URLS = "stun:turn.example.test:3478";
    process.env.WEBRTC_TURN_URLS = "turn:turn.example.test:3478?transport=udp,turns:turn.example.test:5349?transport=tcp";
    process.env.WEBRTC_TURN_SHARED_SECRET = "qa-turn-rest-secret";
    const now = Date.UTC(2026, 7, 30, 12, 0, 0);
    const config = createCallConfig("qa-user", now);
    const expiresAt = Math.floor(now / 1000) + 3_600;
    const username = `${expiresAt}:qa-user`;
    const expected = createHmac("sha1", "qa-turn-rest-secret").update(username).digest("base64");

    assert.equal(config.relayReady, true);
    assert.equal(config.maxParticipants, 6);
    assert.equal(config.ringTimeoutSeconds, 45);
    assert.equal(config.mediaSecurity, "DTLS-SRTP");
    assert.deepEqual(config.iceServers[0], { urls: ["stun:turn.example.test:3478"] });
    assert.deepEqual(config.iceServers[1], {
      urls: [
        "turn:turn.example.test:3478?transport=udp",
        "turns:turn.example.test:5349?transport=tcp",
      ],
      username,
      credential: expected,
    });
    assert.doesNotMatch(JSON.stringify(config), /qa-turn-rest-secret/);
  } finally {
    restore("WEBRTC_STUN_URLS", previous.stun);
    restore("WEBRTC_TURN_URLS", previous.turn);
    restore("WEBRTC_TURN_SHARED_SECRET", previous.secret);
  }
});

test("TURN is not advertised when the server secret is missing", () => {
  const previousTurn = process.env.WEBRTC_TURN_URLS;
  const previousSecret = process.env.WEBRTC_TURN_SHARED_SECRET;
  try {
    process.env.WEBRTC_TURN_URLS = "turn:turn.example.test:3478";
    delete process.env.WEBRTC_TURN_SHARED_SECRET;
    const config = createCallConfig("qa-user");
    assert.equal(config.relayReady, false);
    assert.equal(config.iceServers.some((server) => server.urls.some((url) => url.startsWith("turn:"))), false);
  } finally {
    restore("WEBRTC_TURN_URLS", previousTurn);
    restore("WEBRTC_TURN_SHARED_SECRET", previousSecret);
  }
});

test("TURN health extracts the hostname from standard turn and turns URIs", async () => {
  const previousTurn = process.env.WEBRTC_TURN_URLS;
  const previousSecret = process.env.WEBRTC_TURN_SHARED_SECRET;
  try {
    process.env.WEBRTC_TURN_URLS = "turn:localhost:3478?transport=udp,turns:localhost:5349?transport=tcp";
    process.env.WEBRTC_TURN_SHARED_SECRET = "qa-turn-rest-secret";
    const relay = await inspectCallRelay();
    assert.deepEqual(relay.hosts, ["localhost"]);
    assert.equal(relay.configured, true);
    assert.equal(relay.dnsReady, true);
  } finally {
    restore("WEBRTC_TURN_URLS", previousTurn);
    restore("WEBRTC_TURN_SHARED_SECRET", previousSecret);
  }
});

test("managed TURN credentials stay server-side and return authenticated Cloudflare relays", async () => {
  const previous = {
    keyId: process.env.WEBRTC_CLOUDFLARE_TURN_KEY_ID,
    token: process.env.WEBRTC_CLOUDFLARE_TURN_API_TOKEN,
  };
  try {
    process.env.WEBRTC_CLOUDFLARE_TURN_KEY_ID = "qa-turn-key";
    process.env.WEBRTC_CLOUDFLARE_TURN_API_TOKEN = "qa-private-api-token";
    let requestUrl = "";
    let authorization = "";
    const config = await createResolvedCallConfig("managed-qa-user", Date.UTC(2026, 8, 5), async (url, init) => {
      requestUrl = String(url);
      authorization = String(init?.headers?.Authorization || "");
      return new Response(JSON.stringify({ iceServers: [
        { urls: ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:53"] },
        { urls: ["turn:turn.cloudflare.com:3478?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"], username: "temporary-user", credential: "temporary-credential" },
      ] }), { status: 201, headers: { "Content-Type": "application/json" } });
    });
    assert.match(requestUrl, /\/turn\/keys\/qa-turn-key\/credentials\/generate-ice-servers$/);
    assert.equal(authorization, "Bearer qa-private-api-token");
    assert.equal(config.relayReady, true);
    assert.equal(config.relayProvider, "cloudflare");
    assert.equal(config.iceServers.flatMap((server) => server.urls).some((url) => url.includes(":53")), false);
    assert.doesNotMatch(JSON.stringify(config), /qa-private-api-token|qa-turn-key/);
  } finally {
    restore("WEBRTC_CLOUDFLARE_TURN_KEY_ID", previous.keyId);
    restore("WEBRTC_CLOUDFLARE_TURN_API_TOKEN", previous.token);
  }
});

function restore(key, value) {
  if (value == null) delete process.env[key];
  else process.env[key] = value;
}
