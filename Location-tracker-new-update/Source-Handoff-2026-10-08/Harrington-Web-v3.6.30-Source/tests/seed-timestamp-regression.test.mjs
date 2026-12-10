import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

import {
  ActivityLog,
  CatalogAllocation,
  CatalogIssuance,
  CatalogRequest,
  Client,
  Credential,
  User,
  Visit,
} from "../db/models/index.ts";
test("development seed generates conflict-free MySQL updates", async () => {
  process.env.SEED_DEMO_PASSWORD = `Aa1${randomBytes(24).toString("hex")}`;
  const { seedDatabase } = await import("../db/seed.ts");
  const models = [
    ActivityLog, CatalogAllocation, CatalogIssuance, CatalogRequest, Client, Credential, User, Visit,
  ];

  let updateCount = 0;
  const originals = new Map();

  try {
    for (const Model of models) {
      originals.set(Model, { updateOne: Model.updateOne, exists: Model.exists });
      Model.updateOne = async (_filter, update) => {
        updateCount += 1;
        const set = update?.$set ?? {};
        const setOnInsert = update?.$setOnInsert ?? {};
        for (const path of Object.keys(set)) {
          assert.equal(
            Object.hasOwn(setOnInsert, path),
            false,
            `${Model.modelName} writes ${path} through both $set and $setOnInsert`,
          );
        }
        return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: "seed-test" };
      };
      Model.exists = async () => null;
    }

    await seedDatabase({ resetPasswords: false });
    assert.ok(updateCount > 250, `expected the complete seed workflow, received ${updateCount} updates`);
  } finally {
    delete process.env.SEED_DEMO_PASSWORD;
    for (const Model of models) {
      const original = originals.get(Model);
      Model.updateOne = original.updateOne;
      Model.exists = original.exists;
    }
  }
});
