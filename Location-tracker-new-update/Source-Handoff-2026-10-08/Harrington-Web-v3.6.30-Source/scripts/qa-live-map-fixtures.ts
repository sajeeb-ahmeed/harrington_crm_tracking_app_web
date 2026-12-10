import sharp from "sharp";
import { randomUUID } from "node:crypto";
import { LocationPlace, TrackingSession, User } from "@/db/models";
import { uploadProfilePhoto } from "@/db/gridfs";
import { geohash } from "@/lib/domain/checkpoint-tracking";

const fixtures = [
  { employeeId: "H-9101", initials: "QG", place: "Gulshan, Dhaka", color: "#157A5B" },
  { employeeId: "H-9102", initials: "QB", place: "Banani, Dhaka", color: "#155B8A" },
  { employeeId: "H-9103", initials: "QD", place: "Dhanmondi, Dhaka", color: "#8B5A08" },
] as const;

async function avatarPng(initials: string, color: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">
    <rect width="320" height="320" rx="160" fill="${color}"/>
    <circle cx="160" cy="125" r="58" fill="rgba(255,255,255,.2)"/>
    <path d="M68 292c8-66 47-103 92-103s84 37 92 103" fill="rgba(255,255,255,.2)"/>
    <text x="160" y="184" text-anchor="middle" font-family="Arial, sans-serif" font-size="92" font-weight="800" fill="#fff">${initials}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().resize(320, 320).toBuffer();
}

const results: Array<Record<string, unknown>> = [];
for (const fixture of fixtures) {
  const user = await User.findOne({ employeeId: fixture.employeeId });
  if (!user) throw new Error(`Missing QA employee ${fixture.employeeId}.`);

  if (!user.photoKey) {
    const body = await avatarPng(fixture.initials, fixture.color);
    const file = new File([body], `${fixture.employeeId.toLowerCase()}-qa-avatar.png`, { type: "image/png" });
    user.photoKey = await uploadProfilePhoto(file, { userId: user.id, uploadedBy: "qa-live-map-fixture" });
    await user.save();
  }

  const tracking = await TrackingSession.findOne({ employeeId: user.id, status: "ACTIVE" });
  if (!tracking?.lastLocation) throw new Error(`Missing active tracked position for ${fixture.employeeId}.`);
  const hash = geohash(tracking.lastLocation.latitude, tracking.lastLocation.longitude, 9);
  const place = await LocationPlace.findOneAndUpdate(
    { geohash: hash },
    { $set: {
      placeName: fixture.place,
      area: fixture.place.split(",")[0],
      city: "Dhaka",
      formatted: fixture.place,
      provider: "device",
      resolvedAt: new Date(),
    }, $setOnInsert: {
      id: randomUUID(),
      geohash: hash,
      latitude: tracking.lastLocation.latitude,
      longitude: tracking.lastLocation.longitude,
    } },
    { upsert: true, new: true },
  );
  if (!place) throw new Error(`Could not attach a place to ${fixture.employeeId}.`);
  tracking.lastPlaceId = place.id;
  await tracking.save();
  results.push({ employeeId: fixture.employeeId, place: fixture.place, photo: Boolean(user.photoKey), tracking: "ACTIVE" });
}

console.log(JSON.stringify({ fixtures: results }, null, 2));
