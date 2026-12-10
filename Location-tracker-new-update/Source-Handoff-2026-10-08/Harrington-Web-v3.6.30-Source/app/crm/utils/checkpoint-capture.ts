export async function captureBusinessCheckpoint(): Promise<{
  latitude: number;
  longitude: number;
  accuracy: number;
  capturedAt: string;
  positionSource: "gps" | "network";
  foreground: boolean;
  reason?: string;
}> {
  if (!navigator.geolocation) throw new Error("This browser does not provide geolocation.");
  const capture = () => new Promise<GeolocationPosition>((resolve, reject) => navigator.geolocation.getCurrentPosition(
    resolve, reject, { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
  ));
  let position = await capture();
  if (position.coords.accuracy > 100) position = await capture();
  const checkpoint = {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    accuracy: position.coords.accuracy,
    capturedAt: new Date(position.timestamp).toISOString(),
    positionSource: position.coords.accuracy <= 100 ? "gps" as const : "network" as const,
    foreground: document.visibilityState === "visible",
  };
  if (checkpoint.accuracy <= 100) return checkpoint;
  const reason = window.prompt("GPS accuracy remains above 100 metres. Explain why this field action should still be saved:", "")?.trim();
  if (!reason) throw new Error("A reason is required when GPS accuracy remains above 100 metres.");
  return { ...checkpoint, reason };
}
