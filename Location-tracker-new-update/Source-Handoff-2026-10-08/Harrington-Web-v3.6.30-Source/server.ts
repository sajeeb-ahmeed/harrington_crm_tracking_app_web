import "./lib/env";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import next from "next";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import pinoHttp from "pino-http";
import { Server as SocketIOServer } from "socket.io";
import { config } from "./lib/env";
import { setRealtimeServer } from "./lib/realtime";
import { verifyAccessToken, ACCESS_COOKIE } from "./lib/tokens";
import { verifyLocalSession, LOCAL_SESSION_COOKIE } from "./lib/local-auth";
import { connectDatabase, databaseHealth, disconnectDatabase } from "./db/mysql";
import { Conversation, User } from "./db/models";
import { PERMISSIONS, resolvePermissions, scopedEmployeeIds } from "./lib/permissions";
import { errorFields, logger } from "./lib/logger";
import { publicErrorResult } from "./lib/http-errors";
import { reconcileOpenAttendanceSessions } from "./lib/domain/attendance-reconciliation";
import { handleCallDisconnect, registerCallHandlers } from "./lib/domain/call-runtime";
import { inspectCheckedInTracking } from "./lib/domain/tracking-watchdog";
import { isNativeTokenAuthRequest } from "./lib/request-security";
import { createLoginIdentityRateLimiter, createLoginNetworkRateLimiter } from "./lib/login-rate-limit";
import { employeeOrAddressKey, rateLimitSubject, resolveRateLimitSubject } from "./lib/api-rate-limit";
import { getMobileReleasePolicy, type MobileReleasePolicy } from "./lib/domain/mobile-release-policy";
import { inspectCallRelay } from "./lib/domain/call-config";
import { runLocationRetention } from "./lib/domain/location-retention";
import { observeApiRequest, observeDatabaseProbe, pruneClientPerformanceEvents } from "./lib/domain/performance-monitor";

const dev = process.env.NODE_ENV !== "production";
const corsPolicyError = (message: string) => Object.assign(new Error(message), { status: 403 });
const argumentValue = (name: string): string | undefined => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const hostname =
  argumentValue("--host") || process.env.BIND_HOST?.trim() || "0.0.0.0";
const port = Number(argumentValue("--port") || process.env.PORT || 3000);
const nextApp = next({ dev, hostname, port });
const handle = nextApp.getRequestHandler();

await nextApp.prepare();
if (process.env.SKIP_STARTUP_DB_CONNECT !== "true") {
  await connectDatabase();
  await reconcileOpenAttendanceSessions().catch((error) => logger.error(errorFields(error), "Attendance reconciliation failed at startup"));
  await inspectCheckedInTracking().catch((error) => logger.error(errorFields(error), "Tracking watchdog failed at startup"));
}

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", config.trustProxyHops || false);
app.use(pinoHttp({
  logger,
  genReqId(request, response) {
    const incoming = request.headers["x-request-id"];
    const requestId = typeof incoming === "string" && incoming.trim() ? incoming.trim().slice(0, 100) : randomUUID();
    response.setHeader("X-Request-ID", requestId);
    return requestId;
  },
  customLogLevel(_request, response, error) {
    if (error || response.statusCode >= 500) return "error";
    if (response.statusCode >= 400) return "warn";
    return "info";
  },
}));
app.use((request, _response, nextMiddleware) => {
  request.headers["x-harrington-client-ip"] = request.ip || request.socket.remoteAddress || "unknown";
  nextMiddleware();
});
app.use((request, response, nextMiddleware) => {
  if (!request.path.startsWith("/api/")) return nextMiddleware();
  const startedAt = performance.now();
  response.once("finish", () => {
    observeApiRequest({
      path: request.originalUrl || request.path,
      method: request.method,
      durationMs: performance.now() - startedAt,
      statusCode: response.statusCode,
    });
  });
  nextMiddleware();
});
app.use(helmet({
  contentSecurityPolicy: dev ? false : {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      scriptSrcAttr: ["'none'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:", "https://tile.openstreetmap.org"],
      connectSrc: ["'self'", "ws:", "wss:"],
      fontSrc: ["'self'", "data:"],
      formAction: ["'self'"],
      upgradeInsecureRequests: [],
    },
  },
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: "cross-origin" },
}));
app.use(cors({
  origin(origin, callback) {
    if (!origin || isAllowedOrigin(origin)) return callback(null, true);
    return callback(corsPolicyError("Origin is not allowed by Harrington CRM CORS policy."));
  },
  credentials: true,
}));
app.use(resolveRateLimitSubject());
app.use(rateLimit({
  windowMs: 60_000,
  // Signed-in employees get their own bucket; anonymous traffic (sign-in,
  // token refresh, public pages) shares one bucket per network, so it is sized
  // for a whole office behind one public IP.
  limit: (request) => (rateLimitSubject(request) ? 300 : 900),
  keyGenerator: employeeOrAddressKey,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skip: (request) => request.path.startsWith("/_next/") || request.path === "/favicon.ico",
}));
// Retired app builds: every field-app request carries its build number. When
// the release policy requires an update, refuse old builds with a clear
// message and the new APK link (the app shows server messages as-is), so an
// old install can neither sign in nor check in. Policy is cached for 60 s.
let releasePolicyCache: { loadedAt: number; policy: MobileReleasePolicy } | null = null;
const RELEASE_GATE_EXEMPT = new Set(["/api/mobile/release", "/api/health", "/api/realtime-health"]);
app.use((request, response, nextMiddleware) => {
  if (!request.path.startsWith("/api/") || RELEASE_GATE_EXEMPT.has(request.path)) return nextMiddleware();
  const raw = request.headers["x-harrington-build-number"];
  const build = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : null;
  if (build === null) return nextMiddleware();
  const decide = (policy: MobileReleasePolicy) => {
    if (policy.enforcement !== "REQUIRE_UPDATE" || build >= policy.minimumBuild) return nextMiddleware();
    response.status(426).json({
      error: policy.androidApkUrl
        ? `This version of Harrington Field is no longer supported. Install the new app from: ${policy.androidApkUrl}`
        : "This version of Harrington Field is no longer supported. Ask your administrator for the new app.",
      updateRequired: true,
      minimumBuild: policy.minimumBuild,
      androidApkUrl: policy.androidApkUrl,
    });
  };
  if (releasePolicyCache && Date.now() - releasePolicyCache.loadedAt < 60_000) return decide(releasePolicyCache.policy);
  getMobileReleasePolicy()
    .then((policy) => { releasePolicyCache = { loadedAt: Date.now(), policy }; decide(policy); })
    .catch(() => nextMiddleware()); // never block on a policy lookup failure
});
app.use("/api/local-login", createLoginIdentityRateLimiter({
  windowMs: config.loginRateLimitWindowMinutes * 60_000,
  limit: config.loginIdentityFailureLimit,
}));
app.use("/api/local-login", createLoginNetworkRateLimiter({
  windowMs: config.loginRateLimitWindowMinutes * 60_000,
  limit: config.loginNetworkFailureLimit,
}));
app.use("/api/auth/refresh", rateLimit({
  windowMs: 5 * 60_000,
  // Per public IP. 60 was shared by every phone on one Wi-Fi or carrier NAT and
  // a 429 here left employees with an expired session that could not renew.
  limit: 600,
  standardHeaders: "draft-7",
  legacyHeaders: false,
}));
app.use("/api/register", rateLimit({
  windowMs: 15 * 60_000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many registration attempts. Try again later." },
}));
app.use((request, response, nextMiddleware) => {
  if (request.path.startsWith("/api/")) {
    response.setHeader("Cache-Control", "no-store, max-age=0");
    response.setHeader("Pragma", "no-cache");
    const unsafe = !["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase());
    const origin = typeof request.headers.origin === "string" ? request.headers.origin : "";
    const hasBearer = typeof request.headers.authorization === "string" && /^Bearer\s+\S+/i.test(request.headers.authorization);
    const hasSessionCookie = typeof request.headers.cookie === "string" && /(?:^|;\s*)(?:harrington_access|harrington_refresh|harrington_session)=/.test(request.headers.cookie);
    const fetchSite = typeof request.headers["sec-fetch-site"] === "string" ? request.headers["sec-fetch-site"] : "";
    const nativeTokenAuth = isNativeTokenAuthRequest({
      path: request.path,
      method: request.method,
      contentType: typeof request.headers["content-type"] === "string" ? request.headers["content-type"] : null,
      platform: typeof request.headers["x-client-platform"] === "string" ? request.headers["x-client-platform"] : null,
    });
    if (unsafe && !hasBearer && hasSessionCookie && !nativeTokenAuth) {
      if (origin && !isAllowedOrigin(origin)) {
        response.status(403).json({ error: "Request origin is not authorized." });
        return;
      }
      if (config.strictOriginCheck && !origin && fetchSite !== "same-origin") {
        response.status(403).json({ error: "A verified same-origin request is required." });
        return;
      }
    }
  }
  const contentLength = Number(request.headers["content-length"] || 0);
  if (Number.isFinite(contentLength) && contentLength > 12 * 1024 * 1024) {
    response.status(413).json({ error: "Request body is too large." });
    return;
  }
  response.setHeader("Permissions-Policy", "geolocation=(self), camera=(), microphone=()");
  response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  response.setHeader("X-Content-Type-Options", "nosniff");
  nextMiddleware();
});
app.get("/api/realtime-health", async (_request, response) => {
  const callRelay = await inspectCallRelay();
  response.status(200).json({
    ok: true,
    service: "Harrington realtime",
    socketPath: config.socketPath,
    transports: ["websocket", "polling"],
    callRelay,
  });
});
app.all("*", (request, response, nextMiddleware) => {
  Promise.resolve(handle(request, response)).catch(nextMiddleware);
});
app.use((error: unknown, request: express.Request, response: express.Response, _next: express.NextFunction) => {
  const loggedRequest = request as express.Request & { id?: string | number; log?: { error: (fields: Record<string, unknown>, message: string) => void } };
  loggedRequest.log?.error(errorFields(error), "Unhandled Express middleware error");
  if (response.headersSent) {
    _next(error);
    return;
  }
  const result = publicErrorResult(error, {
    requestId: loggedRequest.id ?? null,
    production: process.env.NODE_ENV === "production",
  });
  response.status(result.status).json(result.body);
});

const server = createServer(app);
const io = new SocketIOServer(server, {
  path: config.socketPath,
  cors: { origin: (origin, callback) => !origin || isAllowedOrigin(origin) ? callback(null, true) : callback(corsPolicyError("Origin is not allowed by Harrington CRM Socket.IO policy.")), credentials: true },
  transports: ["websocket", "polling"],
});
setRealtimeServer(io);

const onlineByUser = new Map<string, Set<string>>();

io.use(async (socket, nextMiddleware) => {
  try {
    const cookies = parseCookies(socket.handshake.headers.cookie || "");
    const access = typeof socket.handshake.auth?.token === "string"
      ? socket.handshake.auth.token
      : cookies[ACCESS_COOKIE] || null;
    const claims = await verifyAccessToken(access);
    const legacyEmail = claims || !config.legacySessionCompat ? null : await verifyLocalSession(cookies[LOCAL_SESSION_COOKIE] || null);
    const user = claims
      ? await User.findOne({ id: claims.sub, status: "ACTIVE" }).lean()
      : legacyEmail
        ? await User.findOne({ email: legacyEmail, status: "ACTIVE" }).lean()
        : null;
    if (!user) return nextMiddleware(new Error("Authentication required."));
    const currentSessionVersion = user.sessionVersion ?? 0;
    if ((claims && claims.sessionVersion !== currentSessionVersion) || (!claims && user.sessionInvalidBefore)) {
      return nextMiddleware(new Error("Session expired. Sign in again."));
    }
    const permissions = await resolvePermissions({
      id: user.id,
      role: user.role,
      roleKey: user.roleKey,
      permissionAllow: user.permissionAllow,
      permissionDeny: user.permissionDeny,
    });
    const employeeScope = await scopedEmployeeIds({ id: user.id, role: user.role, roleKey: user.roleKey || undefined });
    socket.data.userId = user.id;
    socket.data.role = user.roleKey || user.role;
    socket.data.permissions = permissions;
    socket.data.employeeScope = employeeScope;
    socket.data.platform = String(socket.handshake.auth?.platform || "").toLowerCase();
    return nextMiddleware();
  } catch {
    return nextMiddleware(new Error("Authentication failed."));
  }
});

io.on("connection", async (socket) => {
  const userId = String(socket.data.userId);
  socket.join(`user:${userId}`);
  const permissions: string[] = Array.isArray(socket.data.permissions) ? socket.data.permissions.map((permission: unknown) => String(permission)) : [];
  const employeeScope = Array.isArray(socket.data.employeeScope) ? socket.data.employeeScope.map(String) : [userId];
  if (permissions.includes(PERMISSIONS.ATTENDANCE_VIEW)) {
    for (const employeeId of employeeScope) socket.join(`attendance:${employeeId}`);
  }
  const locationPermissions = new Set<string>([PERMISSIONS.LOCATION_VIEW, PERMISSIONS.LOCATION_LIVE, PERMISSIONS.LOCATION_HISTORY]);
  if (permissions.some((permission) => locationPermissions.has(permission))) {
    for (const employeeId of employeeScope) socket.join(`location:${employeeId}`);
  }
  const conversations = await Conversation.find({ isActive: true, memberIds: userId }).select("id memberIds").lean();
  const presenceRecipients = Array.from(new Set<string>(conversations.flatMap((conversation) => conversation.memberIds.map((memberId) => String(memberId)))));
  socket.data.presenceRecipients = presenceRecipients;
  for (const conversation of conversations) socket.join(`conversation:${conversation.id}`);
  const sockets = onlineByUser.get(userId) || new Set<string>();
  sockets.add(socket.id);
  onlineByUser.set(userId, sockets);
  socket.emit("presence:snapshot", { userIds: presenceRecipients.filter((recipientId) => onlineByUser.has(recipientId)) });
  for (const recipientId of presenceRecipients) io.to(`user:${recipientId}`).emit("presence:update", { userId, online: true, updatedAt: new Date().toISOString() });

  socket.on("conversation:join", async (conversationId: string) => {
    if (typeof conversationId !== "string" || conversationId.length >= 100) return;
    const authorized = await Conversation.exists({ id: conversationId, isActive: true, memberIds: userId });
    if (authorized) socket.join(`conversation:${conversationId}`);
  });
  socket.on("conversation:leave", (conversationId: string) => {
    if (typeof conversationId === "string") socket.leave(`conversation:${conversationId}`);
  });
  socket.on("typing:start", async (payload: { conversationId?: string }) => {
    if (payload?.conversationId && await Conversation.exists({ id: payload.conversationId, isActive: true, memberIds: userId })) socket.to(`conversation:${payload.conversationId}`).emit("typing:start", { conversationId: payload.conversationId, userId });
  });
  socket.on("typing:stop", async (payload: { conversationId?: string }) => {
    if (payload?.conversationId && await Conversation.exists({ id: payload.conversationId, isActive: true, memberIds: userId })) socket.to(`conversation:${payload.conversationId}`).emit("typing:stop", { conversationId: payload.conversationId, userId });
  });

  registerCallHandlers(io, socket);

  socket.on("disconnect", () => {
    const current = onlineByUser.get(userId);
    current?.delete(socket.id);
    if (!current?.size) {
      onlineByUser.delete(userId);
      const recipients = Array.isArray(socket.data.presenceRecipients) ? socket.data.presenceRecipients.map(String) : [userId];
      for (const recipientId of recipients) io.to(`user:${recipientId}`).emit("presence:update", { userId, online: false, updatedAt: new Date().toISOString() });
    }
    handleCallDisconnect(io, userId, () => onlineByUser.has(userId));
  });
});

server.listen(port, hostname, () => {
  logger.info({ host: hostname, port, socketPath: config.socketPath }, "Harrington Sales & Marketing CRM ready");
});

const attendanceReconciliationTimer = setInterval(() => {
  void reconcileOpenAttendanceSessions().catch((error) => logger.error(errorFields(error), "Scheduled attendance reconciliation failed"));
}, 5 * 60_000);
attendanceReconciliationTimer.unref();

const trackingWatchdogTimer = setInterval(() => {
  void inspectCheckedInTracking().catch((error) => logger.error(errorFields(error), "Scheduled tracking watchdog failed"));
}, config.trackingWatchdogIntervalSeconds * 1_000);
trackingWatchdogTimer.unref();

void runLocationRetention().catch((error) => logger.error(errorFields(error), "Location retention job failed at startup"));
const locationRetentionTimer = setInterval(() => {
  void runLocationRetention().catch((error) => logger.error(errorFields(error), "Scheduled location retention job failed"));
}, 24 * 60 * 60_000);
locationRetentionTimer.unref();

const probeDatabasePerformance = async () => {
  const startedAt = performance.now();
  try {
    await databaseHealth();
    observeDatabaseProbe(performance.now() - startedAt, true);
  } catch (error) {
    observeDatabaseProbe(performance.now() - startedAt, false);
    logger.warn(errorFields(error), "Database performance probe failed");
  }
};
void probeDatabasePerformance();
const databasePerformanceTimer = setInterval(() => void probeDatabasePerformance(), 60_000);
databasePerformanceTimer.unref();
void pruneClientPerformanceEvents().catch((error) => logger.warn(errorFields(error), "Performance telemetry retention failed"));
const performanceRetentionTimer = setInterval(() => void pruneClientPerformanceEvents().catch((error) => logger.warn(errorFields(error), "Performance telemetry retention failed")), 6 * 60 * 60_000);
performanceRetentionTimer.unref();

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(attendanceReconciliationTimer);
  clearInterval(trackingWatchdogTimer);
  clearInterval(locationRetentionTimer);
  clearInterval(databasePerformanceTimer);
  clearInterval(performanceRetentionTimer);
  logger.info({ signal }, "Closing Harrington CRM safely");
  io.close();
  const forceExit = setTimeout(() => process.exit(1), 10_000);
  forceExit.unref();
  server.close(async () => {
    try {
      await disconnectDatabase();
      process.exit(0);
    } catch (error) {
      logger.error(errorFields(error), "Graceful shutdown failed");
      process.exit(1);
    }
  });
}

process.once("SIGINT", () => { void shutdown("SIGINT"); });
process.once("SIGTERM", () => { void shutdown("SIGTERM"); });
process.on("unhandledRejection", (reason) => {
  logger.error(errorFields(reason), "Unhandled promise rejection");
  void shutdown("UNHANDLED_REJECTION");
});
process.on("uncaughtException", (error) => {
  logger.fatal(errorFields(error), "Uncaught exception");
  void shutdown("UNCAUGHT_EXCEPTION");
});

function isAllowedOrigin(origin: string): boolean {
  if (config.allowedOrigins.includes(origin)) return true;
  if (!dev) return false;
  try {
    const url = new URL(origin);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    return url.hostname === "localhost"
      || url.hostname === "127.0.0.1"
      || url.hostname === "::1"
      || /^10\./.test(url.hostname)
      || /^192\.168\./.test(url.hostname)
      || /^172\.(1[6-9]|2\d|3[01])\./.test(url.hostname);
  } catch {
    return false;
  }
}

function parseCookies(header: string): Record<string, string> {
  return Object.fromEntries(header.split(";").map((part) => part.trim()).filter(Boolean).map((part) => {
    const index = part.indexOf("=");
    const key = index >= 0 ? part.slice(0, index) : part;
    const value = index >= 0 ? part.slice(index + 1) : "";
    try { return [key, decodeURIComponent(value)]; }
    catch { return [key, ""]; }
  }));
}
