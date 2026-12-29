import assert from "node:assert/strict";
import test from "node:test";
import { CHAT_REACTIONS, parseReaction, reactionUpdate } from "../lib/domain/chat-reactions.ts";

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
