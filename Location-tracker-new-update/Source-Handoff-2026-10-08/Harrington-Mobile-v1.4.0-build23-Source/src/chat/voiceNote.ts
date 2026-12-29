// The length and the sound's shape travel inside the file name, so the other
// phone can draw a voice message before it has downloaded it.

export const VOICE_BARS = 40;
const LOUDEST = 15;

export const clock = (seconds: number) => {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

/** Microphone level in decibels to 0..1; speech sits between about -45 and -5. */
export const levelFromDecibels = (decibels: number | undefined) => decibels === undefined ? 0 : Math.min(1, Math.max(0, (decibels + 48) / 43));

/** Squeezes any number of levels into a fixed row of bars, scaled to the loudest moment. */
export function toBars(levels: number[], count = VOICE_BARS): number[] {
  if (!levels.length) return Array.from({ length: count }, () => 0);
  const peak = Math.max(0.25, ...levels);
  return Array.from({ length: count }, (_, index) => {
    const from = Math.floor((index * levels.length) / count);
    const part = levels.slice(from, Math.max(from + 1, Math.floor(((index + 1) * levels.length) / count)));
    return Math.round((Math.max(...part) / peak) * LOUDEST);
  });
}

export const voiceFilename = (seconds: number, bars: number[]) => `voice-message-${Math.max(1, Math.round(seconds))}s-${bars.map((bar) => bar.toString(16)).join("")}.m4a`;

export function readVoiceNote(filename: string): { seconds: number; bars: number[] } | null {
  const match = /^voice-message-(\d{1,4})s-([0-9a-f]{40})\.m4a$/.exec(filename);
  return match?.[2] ? { seconds: Number(match[1]), bars: [...match[2]].map((bar) => Number.parseInt(bar, 16)) } : null;
}
