import assert from "node:assert/strict";
import test from "node:test";
import { CHAT_REACTIONS, parseReaction, reactionNotice, reactionUpdate } from "../lib/domain/chat-reactions.ts";

test("only the offered emojis are stored, and an empty one takes a reaction back", () => {
  for (const emoji of CHAT_REACTIONS) assert.equal(parseReaction(emoji), emoji);
  assert.equal(parseReaction(""), "");
  assert.equal(parseReaction(undefined), "");
  assert.equal(parseReaction("<b>"), null);
  assert.equal(parseReaction("🔥"), null);
});

test("a reaction changes only its own person's entry", () => {
  assert.deepEqual(reactionUpdate("u1", "👍"), { $set: { "reactions.u1": "👍" } });
  assert.deepEqual(reactionUpdate("u1", ""), { $unset: { "reactions.u1": 1 } });
});

const direct = { type: "DIRECT", name: "", memberIds: ["author", "reader"] };
const notice = (message, more = {}) => reactionNotice({ actor: { id: "reader", name: "Reader" }, emoji: "❤️", conversation: direct, message: { senderId: "author", ...message }, ...more });

test("the author of a message is told who reacted, and to what", () => {
  assert.deepEqual(notice({ text: "On my way" }), { userId: "author", title: "Reader", message: "Reacted ❤️ to “On my way”" });
  assert.equal(notice({}, { mimeType: "image/jpeg" }).message, "Reacted ❤️ to your photo");
  assert.equal(notice({}, { mimeType: "audio/mp4" }).message, "Reacted ❤️ to your voice message");
  assert.equal(notice({ kind: "CALL" }).message, "Reacted ❤️ to your call");
  assert.equal(notice({ location: { latitude: 1 } }).message, "Reacted ❤️ to your location");
  assert.deepEqual(notice({ text: "Hi" }, { conversation: { ...direct, type: "GROUP", name: "Field team" } }), { userId: "author", title: "Field team", message: "Reader reacted ❤️ to “Hi”" });
  const long = notice({ text: "আ".repeat(200) }).message;
  assert.ok(long.length < 110 && long.endsWith("…”"));
});

test("no one is told about their own, a removed or an unchanged reaction, or after leaving", () => {
  assert.equal(notice({ senderId: "reader", text: "Mine" }), null);
  assert.equal(notice({ text: "Hi" }, { emoji: "" }), null);
  assert.equal(notice({ text: "Hi", reactions: { reader: "❤️" } }), null);
  assert.ok(notice({ text: "Hi", reactions: { reader: "👍", other: "❤️" } }));
  assert.equal(notice({ text: "Hi" }, { conversation: { ...direct, memberIds: ["reader"] } }), null);
});
