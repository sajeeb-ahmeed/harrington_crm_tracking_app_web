import * as SecureStore from "expo-secure-store";
import * as Crypto from "expo-crypto";
import { ENV } from "../config/env";
import type { Account } from "../types/contracts";

const REFRESH_KEY = "hf_refresh";
const ACCOUNT_KEY = "hf_account";
const PENDING_REVOKE_KEY = "hf_pending_refresh_revoke";
const AUTH_NOTICE_KEY = "hf_auth_notice_v1";
export const LOCATION_CONSENT_VERSION = 2 as const;
const CONSENT_KEY = "hf_location_consent_v2";
const DEVICE_ID_KEY = "hf_device_id";
const PERMISSION_DECISION_KEY = "hf_location_permission_decision_v1";
const PENDING_PERMISSION_INCIDENT_KEY = "hf_pending_location_permission_incident_v1";

let accessToken: string | null = null;

// Android Keystore entries can become unusable after an OS update, a restored
// backup or a lock-screen change on some Samsung/Xiaomi builds. expo-secure-store
// then throws "Could not encrypt/decrypt the value" and sign-in failed with a
// confusing error on exactly those phones. Deleting the damaged entry and
// writing it again recreates the key.
async function writeSecure(key: string, value: string) {
  try {
    await SecureStore.setItemAsync(key, value);
  } catch {
    await SecureStore.deleteItemAsync(key).catch(() => undefined);
    await SecureStore.setItemAsync(key, value);
  }
}

async function readSecure(key: string) {
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    // An undecryptable value is unrecoverable; treat it as absent.
    await SecureStore.deleteItemAsync(key).catch(() => undefined);
    return null;
  }
}
let accessExpiresAt = 0;

export const Session = {
  getAccess: () => accessToken,
  isFresh: () => Boolean(accessToken) && Date.now() < accessExpiresAt,
  hasAccess: () => Boolean(accessToken),

  async set(access: string, refresh: string, expiresIn: number) {
    if (
      typeof access !== "string" ||
      access.length === 0 ||
      typeof refresh !== "string" ||
      refresh.length === 0 ||
      typeof expiresIn !== "number" ||
      !Number.isFinite(expiresIn) ||
      expiresIn <= 0
    ) {
      throw new Error("Invalid mobile authentication session.");
    }
    await writeSecure(REFRESH_KEY, refresh);
    accessToken = access;
    accessExpiresAt =
      Date.now() + expiresIn * 1_000 * ENV.REFRESH_SKEW;
  },

  async getRefresh() {
    return readSecure(REFRESH_KEY);
  },

  async setPendingRevocation(refreshToken: string) {
    await writeSecure(PENDING_REVOKE_KEY, refreshToken);
  },

  async getPendingRevocation() {
    return readSecure(PENDING_REVOKE_KEY);
  },

  async clearPendingRevocation() {
    await SecureStore.deleteItemAsync(PENDING_REVOKE_KEY);
  },

  async setAuthNotice(notice: string) {
    await writeSecure(AUTH_NOTICE_KEY, notice);
  },

  async getAuthNotice() {
    return readSecure(AUTH_NOTICE_KEY);
  },

  async clearAuthNotice() {
    await SecureStore.deleteItemAsync(AUTH_NOTICE_KEY);
  },

  async setAccount(account: Account) {
    await writeSecure(ACCOUNT_KEY, JSON.stringify(account));
  },

  async getAccount(): Promise<Account | null> {
    const value = await readSecure(ACCOUNT_KEY);
    if (!value) return null;
    try {
      return JSON.parse(value) as Account;
    } catch {
      await SecureStore.deleteItemAsync(ACCOUNT_KEY);
      return null;
    }
  },

  async clear() {
    accessToken = null;
    accessExpiresAt = 0;
    await Promise.all([
      SecureStore.deleteItemAsync(REFRESH_KEY),
      SecureStore.deleteItemAsync(ACCOUNT_KEY),
    ]);
  },
};

export type ConsentRecord = {
  version: typeof LOCATION_CONSENT_VERSION;
  accountId: string;
  acceptedAt: string;
  copy: string;
};

export type PermissionDecisionRecord = {
  accountId: string;
  recordedAt: string;
  foregroundPermission: boolean;
  backgroundPermission: boolean;
  locationServicesEnabled: boolean;
  source: "FIRST_USE" | "RUNTIME_CHECK";
};

export type PendingPermissionIncident = PermissionDecisionRecord & {
  reason: "LOCATION_PERMISSION_REQUIRED" | "LOCATION_SERVICE_DISABLED" | "APP_PROCESS_STOPPED_DURING_WORK_SESSION";
};

export const DevicePreferences = {
  async getDeviceId() {
    const existing = await readSecure(DEVICE_ID_KEY);
    if (existing) return existing;
    const created = Crypto.randomUUID();
    await writeSecure(DEVICE_ID_KEY, created);
    return created;
  },
  async getConsent(accountId?: string): Promise<ConsentRecord | null> {
    const value = await readSecure(CONSENT_KEY);
    if (!value) return null;
    try {
      const record = JSON.parse(value) as ConsentRecord;
      if (!record.accountId || (accountId && record.accountId !== accountId)) {
        return null;
      }
      return record;
    } catch {
      return null;
    }
  },

  async setConsent(record: ConsentRecord) {
    await writeSecure(CONSENT_KEY, JSON.stringify(record));
  },

  async setPermissionDecision(record: PermissionDecisionRecord) {
    await writeSecure(PERMISSION_DECISION_KEY, JSON.stringify(record));
  },

  async getPermissionDecision(): Promise<PermissionDecisionRecord | null> {
    const value = await readSecure(PERMISSION_DECISION_KEY);
    if (!value) return null;
    try {
      return JSON.parse(value) as PermissionDecisionRecord;
    } catch {
      return null;
    }
  },

  async setPendingPermissionIncident(record: PendingPermissionIncident) {
    await writeSecure(PENDING_PERMISSION_INCIDENT_KEY, JSON.stringify(record));
  },

  async getPendingPermissionIncident(): Promise<PendingPermissionIncident | null> {
    const value = await readSecure(PENDING_PERMISSION_INCIDENT_KEY);
    if (!value) return null;
    try {
      return JSON.parse(value) as PendingPermissionIncident;
    } catch {
      return null;
    }
  },

  async clearPendingPermissionIncident() {
    await SecureStore.deleteItemAsync(PENDING_PERMISSION_INCIDENT_KEY);
  },

};
