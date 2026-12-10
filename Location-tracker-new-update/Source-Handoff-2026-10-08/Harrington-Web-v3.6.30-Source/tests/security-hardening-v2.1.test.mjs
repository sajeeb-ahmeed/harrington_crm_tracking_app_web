import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";
import { hasValidFileSignature, normalizedChatAttachmentType } from "../lib/file-validation.ts";

const read = (file) => fs.readFile(new URL(`../${file}`, import.meta.url), "utf8");

test("profile and chat file signatures reject scriptable or mislabeled content", async () => {
  const svg = new File(["<svg onload=alert(1)></svg>"], "attack.svg", { type: "image/svg+xml" });
  const fakeJpeg = new File(["not-a-jpeg"], "fake.jpg", { type: "image/jpeg" });
  const jpeg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "photo.jpg", { type: "image/jpeg" });
  const fakeVoice = new File(["not-an-m4a"], "fake.m4a", { type: "audio/mp4" });
  const m4a = new File([new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20, 0, 0, 0, 0])], "voice.m4a", { type: "audio/mp4" });
  const androidM4a = new File([new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0, 0, 0, 0])], "voice.m4a", { type: "application/octet-stream" });
  const unnamedAndroidM4a = new File([new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0, 0, 0, 0])], "blob", { type: "application/octet-stream" });
  assert.equal(await hasValidFileSignature(svg), false);
  assert.equal(await hasValidFileSignature(fakeJpeg), false);
  assert.equal(await hasValidFileSignature(jpeg), true);
  assert.equal(await hasValidFileSignature(fakeVoice), false);
  assert.equal(await hasValidFileSignature(m4a), true);
  assert.equal(normalizedChatAttachmentType(androidM4a), "audio/mp4");
  assert.equal(await hasValidFileSignature(androidM4a, normalizedChatAttachmentType(androidM4a) || ""), true);
  assert.equal(normalizedChatAttachmentType(unnamedAndroidM4a), "audio/mp4");
  assert.equal(await hasValidFileSignature(unnamedAndroidM4a, normalizedChatAttachmentType(unnamedAndroidM4a) || ""), true);
});

test("security-sensitive user updates invalidate both access and refresh sessions", async () => {
  const [tokens, auth, users, server] = await Promise.all([read("lib/tokens.ts"), read("lib/auth.ts"), read("app/api/users/route.ts"), read("server.ts")]);
  assert.match(tokens, /sessionVersion/);
  assert.match(auth, /claims\.sessionVersion !== currentSessionVersion/);
  assert.match(users, /\$inc: \{ sessionVersion: 1 \}/);
  assert.match(users, /RefreshToken\.updateMany/);
  assert.match(server, /claims\.sessionVersion !== currentSessionVersion/);
});

test("security boundaries reject spoofed IP metadata and stale operational timestamps", async () => {
  const [requestSource, server, attendance, checkpoints, tasks, health] = await Promise.all([
    read("lib/request.ts"), read("server.ts"), read("app/api/attendance/route.ts"), read("lib/domain/checkpoint-tracking.ts"), read("app/api/tasks/route.ts"), read("app/api/health/route.ts"),
  ]);
  assert.doesNotMatch(requestSource, /x-forwarded-for|x-real-ip/);
  assert.match(server, /x-harrington-client-ip/);
  // A phone clock running behind no longer rejects checkout; the server
  // records its own receipt time instead.
  assert.match(attendance, /Record the receipt time instead of rejecting the checkout/);
  assert.match(checkpoints, /within two minutes of server time/);
  assert.match(tasks, /Choose at least one task assignee/);
  assert.doesNotMatch(health, /databaseState|connection\.name/);
});
