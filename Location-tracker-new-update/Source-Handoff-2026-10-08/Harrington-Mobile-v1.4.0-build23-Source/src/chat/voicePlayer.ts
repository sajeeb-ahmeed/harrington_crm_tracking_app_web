import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { create } from "zustand";

export const PLAYBACK_AUDIO_MODE = {
  allowsRecording: false,
  interruptionMode: "doNotMix" as const,
  playsInSilentMode: true,
  shouldPlayInBackground: false,
  shouldRouteThroughEarpiece: false,
};

export type VoiceSource = { id: string; seconds: number; load: () => Promise<string> };

type VoiceState = {
  id: string | null;
  status: "loading" | "playing" | "paused" | "failed";
  position: number;
  duration: number;
  rate: number;
};

const RATES = [1, 1.5, 2];

// One player for the whole app: starting a voice message stops the one before.
export const useVoicePlayer = create<VoiceState>(() => ({ id: null, status: "paused", position: 0, duration: 0, rate: 1 }));

let player: AudioPlayer | null = null;
let turn = 0;
let findNext: ((id: string) => VoiceSource | null) | null = null;

function getPlayer(): AudioPlayer {
  if (player) return player;
  player = createAudioPlayer(null, { updateInterval: 80 });
  player.shouldCorrectPitch = true;
  player.addListener("playbackStatusUpdate", (status) => {
    const now = useVoicePlayer.getState();
    if (!now.id || (now.status === "loading" && !status.playing)) return;
    if (status.didJustFinish) {
      const next = findNext?.(now.id) ?? null;
      stopVoice();
      if (next) void toggleVoice(next);
      return;
    }
    useVoicePlayer.setState({
      status: status.playing ? "playing" : "paused",
      position: status.currentTime,
      duration: status.duration > 0 ? status.duration : now.duration,
    });
  });
  return player;
}

export async function toggleVoice(source: VoiceSource): Promise<void> {
  const now = useVoicePlayer.getState();
  if (now.id === source.id && now.status === "playing") { getPlayer().pause(); return; }
  if (now.id === source.id && now.status === "paused") { getPlayer().play(); return; }
  if (now.id === source.id && now.status === "loading") return;
  player?.pause();
  turn += 1;
  const mine = turn;
  useVoicePlayer.setState({ id: source.id, status: "loading", position: 0, duration: source.seconds });
  try {
    const uri = await source.load();
    if (mine !== turn) return;
    await setAudioModeAsync(PLAYBACK_AUDIO_MODE);
    if (mine !== turn) return;
    const audio = getPlayer();
    audio.replace({ uri });
    audio.setPlaybackRate(useVoicePlayer.getState().rate);
    audio.play();
  } catch {
    if (mine === turn) useVoicePlayer.setState({ status: "failed" });
  }
}

export function seekVoice(id: string, fraction: number) {
  const now = useVoicePlayer.getState();
  if (now.id !== id || now.status === "loading" || !now.duration) return;
  const position = Math.min(0.99, Math.max(0, fraction)) * now.duration;
  useVoicePlayer.setState({ position });
  void getPlayer().seekTo(position).catch(() => undefined);
}

export function nextVoiceRate() {
  const rate = RATES[(RATES.indexOf(useVoicePlayer.getState().rate) + 1) % RATES.length] ?? 1;
  useVoicePlayer.setState({ rate });
  player?.setPlaybackRate(rate);
}

export function stopVoice() {
  turn += 1;
  if (useVoicePlayer.getState().id) player?.pause();
  useVoicePlayer.setState({ id: null, status: "paused", position: 0, duration: 0 });
}

/** The open chat says which voice message follows another, so they play on by themselves. */
export function setNextVoice(next: typeof findNext) {
  findNext = next;
}
