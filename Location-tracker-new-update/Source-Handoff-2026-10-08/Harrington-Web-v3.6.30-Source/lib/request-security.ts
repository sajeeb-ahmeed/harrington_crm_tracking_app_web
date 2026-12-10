const NATIVE_CLIENT_PLATFORMS = new Set(["android", "ios", "native"]);

type NativeTokenAuthRequest = {
  path: string;
  method: string;
  contentType?: string | null;
  platform?: string | null;
};

/**
 * Native authentication is token/body based, not cookie based. React Native's
 * networking layer can nevertheless retain Set-Cookie values from an older
 * response. Restrict the compatibility path to the JSON auth endpoints so a
 * stale native cookie cannot make the CSRF middleware reject sign-in/refresh.
 */
export function isNativeTokenAuthRequest(request: NativeTokenAuthRequest): boolean {
  const platform = (request.platform || "").trim().toLowerCase();
  const method = request.method.trim().toUpperCase();
  const path = request.path.split("?", 1)[0];
  const jsonBody = (request.contentType || "").toLowerCase().startsWith("application/json");
  const supportedEndpoint =
    (path === "/api/local-login" && (method === "POST" || method === "DELETE")) ||
    (path === "/api/auth/refresh" && method === "POST");

  return isNativeClientPlatform(platform) && jsonBody && supportedEndpoint;
}

export function isNativeClientPlatform(platform: string | null | undefined): boolean {
  return NATIVE_CLIENT_PLATFORMS.has((platform || "").trim().toLowerCase());
}

/**
 * Some reverse proxies do not forward non-standard client headers. Native
 * authentication therefore carries the platform in both the header and its
 * JSON body. Either allow-listed value is sufficient; arbitrary strings never
 * enable the native token response.
 */
export function resolveNativeClientPlatform(
  headerPlatform: string | null | undefined,
  bodyPlatform: string | null | undefined,
): boolean {
  return isNativeClientPlatform(headerPlatform) || isNativeClientPlatform(bodyPlatform);
}

/** Native token endpoints never authenticate from the platform cookie jar. */
export function selectRefreshCredential(input: {
  nativeClient: boolean;
  nativeRefreshToken?: string | null;
  cookieRefreshToken?: string | null;
}): string {
  return input.nativeClient
    ? (input.nativeRefreshToken || "")
    : (input.cookieRefreshToken || "");
}
