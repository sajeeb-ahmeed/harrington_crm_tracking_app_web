export type OperationalIssueCounts = {
  overdueTasks?: number | null;
  overdueFollowUps?: number | null;
  blockedRequests?: number | null;
};

const count = (value?: number | null) =>
  Math.max(0, Math.floor(Number(value) || 0));

export function operationalIssueCount(
  counts: OperationalIssueCounts,
): number {
  return count(counts.overdueTasks)
    + count(counts.overdueFollowUps)
    + count(counts.blockedRequests);
}

export function operationalIssueDestination(
  counts: OperationalIssueCounts,
): "tasks" | "followups" | "catalogs" {
  if (count(counts.overdueTasks) > 0) return "tasks";
  if (count(counts.overdueFollowUps) > 0) return "followups";
  return "catalogs";
}
