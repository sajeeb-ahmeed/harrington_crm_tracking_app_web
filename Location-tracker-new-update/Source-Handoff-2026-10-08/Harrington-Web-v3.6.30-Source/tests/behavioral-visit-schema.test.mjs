import assert from "node:assert/strict";
import test from "node:test";
import { VisitCreateBody, VisitPatchBody } from "../lib/schemas.ts";

const base = {
  clientId: "client-1",
  userId: "sales-1",
  visitDate: "2026-07-25",
  title: "Catalog handover",
  purpose: "Catalog presentation",
  outcome: "Successful",
  products: "Bathware collection",
  notes: "MySQL validation regression",
  visitedWithCatalog: true,
  catalogAction: "DISTRIBUTED",
  catalogType: "Signature Collection 2026",
  catalogReceiver: "Ayesha Rahman",
  catalogDistributionNote: "Received during QA",
  followUpDate: "",
  location: "Dhaka",
};

test("visit creation accepts no follow-up", () => {
  const parsed = VisitCreateBody.parse(base);
  assert.equal(parsed.followUpDate, "");
});

test("visit patch accepts supported lifecycle states", () => {
  for (const status of ["PLANNED", "IN_PROGRESS", "FOLLOW_UP", "COMPLETED", "CANCELLED"]) {
    assert.equal(VisitPatchBody.parse({ id: "visit-1", status }).status, status);
  }
});

test("visit validation rejects unsupported lifecycle states", () => {
  assert.equal(VisitPatchBody.safeParse({ id: "visit-1", status: "PENDING" }).success, false);
});
