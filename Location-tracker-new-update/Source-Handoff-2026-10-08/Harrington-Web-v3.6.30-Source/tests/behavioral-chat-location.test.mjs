import assert from "node:assert/strict";
import test from "node:test";
import { presentMessageLocation } from "../lib/domain/chat-location.ts";
import { requiresActiveMobileChatSession } from "../lib/domain/mobile-chat-session.ts";
import { DEFAULT_ROLES, PERMISSIONS } from "../lib/permissions.ts";

test("message location is redacted without the dedicated permission result", () => {
  const source = {
    id: "message-1",
    senderId: "field-user-1",
    text: "Arrived at the client",
    location: { latitude: 23.7925, longitude: 90.4078, accuracy: 12 },
  };

  const redacted = presentMessageLocation(source, false);
  assert.equal(redacted.locationShared, true);
  assert.equal(redacted.location, null);
  assert.equal(redacted.text, source.text);

  const authorized = presentMessageLocation(source, true);
  assert.equal(authorized.locationShared, true);
  assert.deepEqual(authorized.location, source.location);
});

test("chat location permission defaults only to Super Admin and HR", () => {
  assert.equal(DEFAULT_ROLES.SUPER_ADMIN.permissions.includes(PERMISSIONS.CHAT_LOCATION_VIEW), true);
  assert.equal(DEFAULT_ROLES.HR.permissions.includes(PERMISSIONS.CHAT_LOCATION_VIEW), true);
  assert.equal(DEFAULT_ROLES.ADMIN.permissions.includes(PERMISSIONS.CHAT_LOCATION_VIEW), false);
  assert.equal(DEFAULT_ROLES.SALES_MANAGER.permissions.includes(PERMISSIONS.CHAT_LOCATION_VIEW), false);
  assert.equal(DEFAULT_ROLES.SALES_USER.permissions.includes(PERMISSIONS.CHAT_LOCATION_VIEW), false);
});

test("a message without a work snapshot does not claim one was shared", () => {
  const message = presentMessageLocation({ senderId: "field-user-1", location: null }, false);
  assert.equal(message.locationShared, false);
  assert.equal(message.location, null);
});

test("field messaging requires attendance only for native field roles", () => {
  assert.equal(requiresActiveMobileChatSession("native", "SALES_USER"), true);
  assert.equal(requiresActiveMobileChatSession("native", "SALES_MANAGER"), true);
  assert.equal(requiresActiveMobileChatSession("native", "HR"), false);
  assert.equal(requiresActiveMobileChatSession("native", "SUPER_ADMIN"), false);
  assert.equal(requiresActiveMobileChatSession("web", "SALES_USER"), false);
});
