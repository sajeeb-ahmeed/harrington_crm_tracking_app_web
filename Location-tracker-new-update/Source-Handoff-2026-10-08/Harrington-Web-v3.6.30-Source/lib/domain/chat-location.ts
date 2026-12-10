export type MessageWithLocation = {
  senderId: string;
  location?: unknown | null;
};

/**
 * Never serialize message coordinates to an unauthorized chat client. The
 * boolean lets every client render a non-sensitive "context secured" state
 * without exposing latitude, longitude, accuracy, or capture time.
 */
export function presentMessageLocation<T extends MessageWithLocation>(
  message: T,
  canViewLocation: boolean,
): T & { locationShared: boolean; location: T["location"] | null } {
  const locationShared = Boolean(message.location);
  return {
    ...message,
    locationShared,
    location: locationShared && canViewLocation ? message.location ?? null : null,
  };
}
