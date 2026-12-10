import { config } from "@/lib/env";

export const LOCAL_SESSION_COOKIE = "harrington_session";
export const LOCAL_SESSION_MAX_AGE = config.sessionMaxAgeSeconds;

export function isLocalRequest(_request: Request): boolean {
  void _request;
  return config.allowLocalAuth;
}

export async function createLocalSession(email: string): Promise<string> {
  const payload = encodeBase64Url(
    new TextEncoder().encode(
      JSON.stringify({ email: email.toLowerCase(), exp: Math.floor(Date.now() / 1000) + LOCAL_SESSION_MAX_AGE }),
    ),
  );
  return `${payload}.${await sign(payload)}`;
}

export async function verifyLocalSession(token: string | null): Promise<string | null> {
  if (!token) return null;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra || !(await verifySignature(payload, signature))) return null;
  try {
    const decoded = JSON.parse(new TextDecoder().decode(decodeBase64Url(payload))) as { email?: string; exp?: number };
    const email = decoded.email?.toLowerCase();
    if (!email || !decoded.exp || decoded.exp <= Math.floor(Date.now() / 1000)) return null;
    return email;
  } catch {
    return null;
  }
}

export function readCookie(request: Request, name: string): string | null {
  const cookies = request.headers.get("cookie") ?? "";
  for (const item of cookies.split(";")) {
    const [key, ...value] = item.trim().split("=");
    if (key === name) {
      try { return decodeURIComponent(value.join("=")); }
      catch { return null; }
    }
  }
  return null;
}

export async function hashLocalPassword(password: string): Promise<{ hash: string; salt: string }> {
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivePassword(password, saltBytes);
  return { hash: encodeBase64Url(hash), salt: encodeBase64Url(saltBytes) };
}

export async function verifyLocalPassword(password: string, hash: string, salt: string): Promise<boolean> {
  try {
    const candidate = await derivePassword(password, decodeBase64Url(salt));
    const expected = decodeBase64Url(hash);
    if (candidate.length !== expected.length) return false;
    let difference = 0;
    candidate.forEach((byte, index) => { difference |= byte ^ expected[index]; });
    return difference === 0;
  } catch {
    return false;
  }
}

async function derivePassword(password: string, salt: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", iterations: 210_000, salt: salt.buffer as ArrayBuffer },
    key,
    256,
  );
  return new Uint8Array(bits);
}

async function signingKey() {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(config.sessionSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function sign(payload: string): Promise<string> {
  const signature = await crypto.subtle.sign("HMAC", await signingKey(), new TextEncoder().encode(payload));
  return encodeBase64Url(new Uint8Array(signature));
}

async function verifySignature(payload: string, signature: string): Promise<boolean> {
  try {
    const decodedSignature = decodeBase64Url(signature);
    // Reject non-canonical base64url spellings before verification. Some
    // trailing-character changes can otherwise decode to the same bytes.
    if (encodeBase64Url(decodedSignature) !== signature) return false;
    return crypto.subtle.verify(
      "HMAC",
      await signingKey(),
      decodedSignature.buffer as ArrayBuffer,
      new TextEncoder().encode(payload),
    );
  } catch {
    return false;
  }
}

function encodeBase64Url(value: Uint8Array): string {
  return Buffer.from(value).toString("base64url");
}

function decodeBase64Url(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, "base64url"));
}
