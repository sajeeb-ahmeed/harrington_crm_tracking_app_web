import { Asset } from "expo-asset";
import { type AudioPlayer, createAudioPlayer } from "expo-audio";

const PROGRESS_EVERY_MS = 1_000;

async function soundFile(): Promise<string | null> {
  // As a real file: the player cannot open a sound inside the app package.
  const sound = Asset.fromModule(require("../../assets/sounds/ringback.wav"));
  if (!sound.localUri?.startsWith("file:///data/")) await sound.downloadAsync();
  return sound.localUri;
}

/**
 * Repeats the ring-ring tone until the returned function is called. The player
 * runs outside JavaScript, so its progress reports keep coming when Android has
 * frozen JavaScript timers. No setAudioModeAsync here: it would switch the
 * phone out of call mode.
 */
export function playLoop({ volume, onProgress }: { volume: number; onProgress?: () => void }): () => void {
  let stopped = false;
  let player: AudioPlayer | null = null;
  const release = () => {
    const current = player;
    player = null;
    try { current?.pause(); } catch { /* already released */ }
    try { current?.remove(); } catch { /* already released */ }
  };
  void (async () => {
    const uri = await soundFile();
    if (stopped || !uri) return;
    player = createAudioPlayer({ uri }, { updateInterval: PROGRESS_EVERY_MS });
    player.volume = volume;
    player.loop = true;
    player.addListener("playbackStatusUpdate", (status) => {
      if (stopped) return;
      onProgress?.();
      // Android pauses other sounds when it registers a call or the app leaves
      // the screen, a moment after the tone started.
      if (!stopped && !status.playing && !status.isBuffering) {
        try { player?.play(); } catch { /* released in the meantime */ }
      }
    });
    player.play();
  })().catch(release);
  return () => {
    stopped = true;
    release();
  };
}
