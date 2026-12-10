import assert from "node:assert/strict";
import test from "node:test";
import { emitRealtime, setRealtimeServer } from "../lib/realtime.ts";

test("realtime emits once to the union of unique rooms", () => {
  const calls = [];
  const fakeIo = {
    to(rooms) {
      calls.push({ rooms, event: null, payload: null });
      return {
        emit(event, payload) {
          calls[0].event = event;
          calls[0].payload = payload;
        },
      };
    },
  };

  setRealtimeServer(fakeIo);
  const payload = { id: "message-1" };
  emitRealtime("message:new", payload, ["conversation:one", "user:two", "user:two", ""]);

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].rooms, ["conversation:one", "user:two"]);
  assert.equal(calls[0].event, "message:new");
  assert.equal(calls[0].payload, payload);
});
