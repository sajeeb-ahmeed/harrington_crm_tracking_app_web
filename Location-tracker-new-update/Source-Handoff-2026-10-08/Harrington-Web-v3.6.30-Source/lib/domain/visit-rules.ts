export type CatalogAction = "NONE" | "PRESENTED" | "DISTRIBUTED";

export type CatalogInput = {
  visitedWithCatalog: boolean;
  catalogAction: CatalogAction;
  catalogType: string | null;
  catalogReceiver: string | null;
  catalogDistributionNote: string | null;
};

export class VisitRuleError extends Error {
  readonly status = 400;
}

export function optionalVisitText(value: unknown, maximum: number): string {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

export function validDateOnly(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? value : null;
}

export function deriveVisitStatus(outcome: string, nextAction: string): "PLANNED" | "FOLLOW_UP" | "COMPLETED" {
  if (outcome === "Planned") return "PLANNED";
  if (nextAction || outcome === "Follow-up required") return "FOLLOW_UP";
  return "COMPLETED";
}

export function parseCatalogInput(
  body: Record<string, unknown>,
  defaultReceiver: string,
  existing?: CatalogInput,
): CatalogInput {
  const rawVisited = body.visitedWithCatalog;
  const visitedWithCatalog = rawVisited === undefined
    ? (existing?.visitedWithCatalog ?? false)
    : typeof rawVisited === "boolean"
      ? rawVisited
      : ["YES", "TRUE", "1", "ON"].includes(String(rawVisited).toUpperCase());
  const requestedAction = typeof body.catalogAction === "string" ? body.catalogAction.toUpperCase() : existing?.catalogAction;
  const catalogAction: CatalogAction = !visitedWithCatalog
    ? "NONE"
    : requestedAction === "DISTRIBUTED"
      ? "DISTRIBUTED"
      : "PRESENTED";
  const catalogType = catalogAction === "NONE"
    ? null
    : optionalVisitText(body.catalogType, 160) || existing?.catalogType || "Harrington Product Catalog";
  const catalogReceiver = catalogAction === "DISTRIBUTED"
    ? optionalVisitText(body.catalogReceiver, 160) || existing?.catalogReceiver || defaultReceiver
    : null;
  const catalogDistributionNote = catalogAction === "NONE"
    ? null
    : optionalVisitText(body.catalogDistributionNote, 600) || existing?.catalogDistributionNote || null;
  if (catalogAction === "DISTRIBUTED" && !catalogType) {
    throw new VisitRuleError("Choose the catalog collection being distributed.");
  }
  return { visitedWithCatalog, catalogAction, catalogType, catalogReceiver, catalogDistributionNote };
}
