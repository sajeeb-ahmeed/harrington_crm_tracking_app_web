import assert from "node:assert/strict";
import test from "node:test";
import {
  progressForVisitStatus,
  serializeVisit,
} from "../lib/domain/visit-serialization.ts";

const baseVisit = {
  id: "visit-1",
  clientId: "client-1",
  userId: "user-1",
  visitDate: "2026-07-25",
  title: "Product presentation",
  purpose: "Present new catalog",
  outcome: "Positive",
  products: "One-piece commode",
  notes: "Requested quotation",
  visitedWithCatalog: true,
  catalogAction: "PRESENTED",
  catalogType: "Bathware",
  catalogCode: null,
  catalogReceiver: null,
  catalogDistributionNote: null,
  catalogDistributedAt: null,
  nextAction: "Send quotation",
  followUpDate: "2026-07-28",
  followUpStatus: "OPEN",
  followUpCompletedAt: null,
  followUpCompletionNote: null,
  status: "FOLLOW_UP",
  location: "Gulshan, Dhaka",
  createdAt: new Date("2026-07-25T06:00:00.000Z"),
  updatedAt: new Date("2026-07-25T07:00:00.000Z"),
};

const client = {
  id: "client-1",
  businessName: "Example Architects",
  contactName: "A. Rahman",
  contactDesignation: "Principal Architect",
  email: "contact@example.com",
  phone: "+8801712345678",
  location: "Gulshan, Dhaka",
  address: "Road 1, Gulshan",
  businessType: "Architecture Firm",
  clientType: "ARCHITECT",
  website: "https://example.com",
  ownerUserId: "user-1",
  status: "ACTIVE",
};

test("visit status progress remains stable", () => {
  assert.equal(progressForVisitStatus("PLANNED"), 25);
  assert.equal(progressForVisitStatus("FOLLOW_UP"), 65);
  assert.equal(progressForVisitStatus("COMPLETED"), 100);
  assert.equal(progressForVisitStatus("CANCELLED"), 0);
});

test("serializeVisit enriches visit records for the CRM UI", () => {
  const result = serializeVisit(
    baseVisit,
    new Map([[client.id, client]]),
    new Map([["user-1", "Sales Executive"]]),
    new Map([["client-1", { clientId: "client-1", catalogCode: "CAT-001" }]]),
  );

  assert.equal(result.clientName, "Example Architects");
  assert.equal(result.userName, "Sales Executive");
  assert.equal(result.progress, 65);
  assert.equal(result.clientCurrentCatalogCode, "CAT-001");
  assert.equal(result.client?.currentCatalogCode, "CAT-001");
  assert.equal(result.followUpStatus, "OPEN");
  assert.equal(result.createdAt, "2026-07-25T06:00:00.000Z");
});

test("serializeVisit uses safe fallbacks when related records are missing", () => {
  const result = serializeVisit(
    { ...baseVisit, status: "PLANNED", followUpStatus: null },
    new Map(),
    new Map(),
    new Map(),
  );

  assert.equal(result.clientName, "Unknown client");
  assert.equal(result.userName, "Unknown representative");
  assert.equal(result.client, null);
  assert.equal(result.clientCurrentCatalogCode, null);
  assert.equal(result.progress, 25);
});
