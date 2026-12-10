import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

import { Credential, User } from "../db/models/index.ts";
import { ensureAutomaticSuperAdmin } from "../db/automatic-superadmin.ts";

test("production startup provisions Super Admin once without resetting it on restart", async () => {
  const originalEnvironment = {
    NODE_ENV: process.env.NODE_ENV,
    PROVISION_SUPERADMIN: process.env.PROVISION_SUPERADMIN,
    SUPERADMIN_EMAIL: process.env.SUPERADMIN_EMAIL,
    SUPERADMIN_PASSWORD: process.env.SUPERADMIN_PASSWORD,
    RESET_SUPERADMIN_PASSWORD: process.env.RESET_SUPERADMIN_PASSWORD,
  };
  const originals = {
    userFindOne: User.findOne,
    userUpdateOne: User.updateOne,
    credentialExists: Credential.exists,
    credentialUpdateOne: Credential.updateOne,
  };
  const userUpdates = [];
  const credentialUpdates = [];

  try {
    process.env.NODE_ENV = "production";
    delete process.env.PROVISION_SUPERADMIN;
    process.env.SUPERADMIN_EMAIL = "superadmin@harrington.local";
    process.env.SUPERADMIN_PASSWORD = `Aa1${randomBytes(24).toString("hex")}`;
    process.env.RESET_SUPERADMIN_PASSWORD = "false";

    User.findOne = () => ({ lean: async () => null });
    User.updateOne = async (filter, update, options) => {
      userUpdates.push({ filter, update, options });
      return { acknowledged: true };
    };
    Credential.exists = async () => false;
    Credential.updateOne = async (filter, update, options) => {
      credentialUpdates.push({ filter, update, options });
      return { acknowledged: true };
    };

    await ensureAutomaticSuperAdmin();
    assert.equal(userUpdates.length, 1);
    assert.equal(credentialUpdates.length, 1);
    assert.equal(userUpdates[0].update.$set.email, "superadmin@harrington.local");
    assert.equal(userUpdates[0].update.$set.role, "SUPER_ADMIN");
    assert.equal(userUpdates[0].update.$setOnInsert.name, "Harrington Super Admin");
    assert.equal(userUpdates[0].update.$setOnInsert.bio, "Primary Harrington CRM Super Administrator.");
    assert.equal(userUpdates[0].update.$setOnInsert.photoKey, null);
    assert.ok(credentialUpdates[0].update.$set.passwordHash);

    userUpdates.length = 0;
    credentialUpdates.length = 0;
    delete process.env.SUPERADMIN_PASSWORD;
    User.findOne = () => ({
      lean: async () => ({
        id: "existing-superadmin",
        email: "superadmin@harrington.local",
        employeeId: "H-SA-001",
        sessionVersion: 4,
        name: "Edited Administrator",
        phone: "+8801999999999",
        location: "Gulshan",
        about: "Edited about",
        bio: "Edited biography",
        photoKey: "persisted-photo-key",
      }),
    });
    Credential.exists = async () => true;

    await ensureAutomaticSuperAdmin();
    assert.equal(userUpdates.length, 1);
    assert.equal(credentialUpdates.length, 1);
    assert.equal(userUpdates[0].update.$inc, undefined);
    assert.equal(userUpdates[0].update.$set.sessionInvalidBefore, undefined);
    for (const editableField of ["name", "phone", "normalizedPhone", "location", "territory", "manager", "managerUserId", "designation", "department", "departmentId", "about", "bio", "photoKey"]) {
      assert.equal(userUpdates[0].update.$set[editableField], undefined, `${editableField} must survive a server restart`);
    }
    assert.deepEqual(Object.keys(credentialUpdates[0].update.$set).sort(), ["email", "updatedAt"]);
  } finally {
    User.findOne = originals.userFindOne;
    User.updateOne = originals.userUpdateOne;
    Credential.exists = originals.credentialExists;
    Credential.updateOne = originals.credentialUpdateOne;
    for (const [key, value] of Object.entries(originalEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
