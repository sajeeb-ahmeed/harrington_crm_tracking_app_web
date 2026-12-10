export type LocationSequenceState = {
  highestReceived: number;
  contiguousAcknowledged: number;
  missing: number[];
};

const MAX_TRACKED_GAPS = 5_000;

export function mergeLocationSequences(
  previous: Partial<LocationSequenceState>,
  reported: number[],
): LocationSequenceState {
  let highestReceived = Math.max(0, Math.floor(previous.highestReceived ?? 0));
  let contiguousAcknowledged = Math.max(0, Math.floor(previous.contiguousAcknowledged ?? highestReceived));
  const missing = new Set(
    (previous.missing ?? [])
      .filter((value) => Number.isInteger(value) && value > contiguousAcknowledged && value <= highestReceived)
      .slice(0, MAX_TRACKED_GAPS),
  );

  const sequences = [...new Set(reported.filter((value) => Number.isInteger(value) && value > 0))]
    .sort((left, right) => left - right);
  for (const sequence of sequences) {
    if (sequence <= contiguousAcknowledged) continue;
    if (sequence <= highestReceived) {
      missing.delete(sequence);
      continue;
    }
    for (let gap = highestReceived + 1; gap < sequence && missing.size < MAX_TRACKED_GAPS; gap += 1) {
      missing.add(gap);
    }
    highestReceived = sequence;
  }

  const orderedMissing = [...missing].sort((left, right) => left - right);
  contiguousAcknowledged = orderedMissing.length ? orderedMissing[0] - 1 : highestReceived;
  return { highestReceived, contiguousAcknowledged, missing: orderedMissing };
}
