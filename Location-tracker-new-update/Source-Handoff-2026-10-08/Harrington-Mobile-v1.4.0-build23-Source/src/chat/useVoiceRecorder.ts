import { getRecordingPermissionsAsync, RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from "expo-audio";
import { File, Paths } from "expo-file-system";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { userFacingError } from "../api/client";
import { keepScreenOn } from "../calls/keepScreenOn";
import { levelFromDecibels, toBars, voiceFilename } from "./voiceNote";
import { PLAYBACK_AUDIO_MODE, stopVoice } from "./voicePlayer";

export type VoiceDraft = { uri: string; name: string; seconds: number; bars: number[] };
export type RecorderPhase = "idle" | "recording" | "review";

// One clear voice channel at the bitrate each stereo channel had before: the
// same sound in half the data, so it sends and opens twice as fast.
const VOICE_RECORDING = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64_000, isMeteringEnabled: true };
const MAX_SECONDS = 5 * 60;
const SHORTEST_SECONDS = 0.8;

export function useVoiceRecorder(onProblem: (message: string) => void) {
  const recorder = useAudioRecorder(VOICE_RECORDING);
  const [phase, setPhase] = useState<RecorderPhase>("idle");
  const [draft, setDraft] = useState<VoiceDraft | null>(null);
  const levels = useRef<number[]>([]);
  const recording = useRef(false);
  const running = useRef(false);
  const problem = useRef(onProblem);
  problem.current = onProblem;

  /** Resolves true once the microphone runs. */
  const start = useCallback(async (): Promise<boolean> => {
    if (recording.current) return true;
    recording.current = true;
    stopVoice();
    try {
      // Asking, even when it is already allowed, puts the app in the background for a moment.
      const allowed = (await getRecordingPermissionsAsync()).granted || (await requestRecordingPermissionsAsync()).granted;
      if (!allowed) throw new Error("Allow the microphone for Harrington in Android Settings to record a voice message.");
      await setAudioModeAsync({ ...PLAYBACK_AUDIO_MODE, allowsRecording: true });
      await recorder.prepareToRecordAsync();
      if (!recording.current) {
        // Let go before the microphone was ready.
        await recorder.stop().catch(() => undefined);
        return false;
      }
      levels.current = [];
      recorder.record();
      running.current = true;
      keepScreenOn(true, "recording");
      setDraft(null);
      setPhase("recording");
      return true;
    } catch (reason) {
      recording.current = false;
      setPhase("idle");
      problem.current(userFacingError(reason, "Voice recording could not start."));
      return false;
    }
  }, [recorder]);

  const end = useCallback(async () => {
    recording.current = false;
    running.current = false;
    keepScreenOn(false, "recording");
    const seconds = recorder.getStatus().durationMillis / 1000;
    try { await recorder.stop(); } catch { /* Nothing was recorded yet. */ }
    await setAudioModeAsync(PLAYBACK_AUDIO_MODE).catch(() => undefined);
    return { seconds, uri: recorder.uri };
  }, [recorder]);

  const cancel = useCallback(async () => {
    const saved = draft;
    setDraft(null);
    setPhase("idle");
    stopVoice();
    const uri = recording.current ? (await end()).uri : saved?.uri;
    try { if (uri) new File(uri).delete(); } catch { /* Android clears the cache itself. */ }
  }, [draft, end]);

  /** Stops and keeps the recording; null when it was too short to be a message. */
  const finish = useCallback(async (): Promise<VoiceDraft | null> => {
    if (!recording.current) return draft;
    const { seconds, uri } = await end();
    if (!uri || seconds < SHORTEST_SECONDS) {
      setPhase("idle");
      return null;
    }
    const bars = toBars(levels.current);
    const name = voiceFilename(seconds, bars);
    const file = new File(Paths.cache, name);
    try {
      if (file.exists) file.delete();
      await new File(uri).move(file);
    } catch (reason) {
      setPhase("idle");
      problem.current(userFacingError(reason, "The voice message could not be kept."));
      return null;
    }
    const kept = { uri: file.uri, name, seconds, bars };
    setDraft(kept);
    setPhase("review");
    return kept;
  }, [draft, end]);

  /** The recording left as a message; its file now belongs to that message. */
  const clear = useCallback(() => { setDraft(null); setPhase("idle"); }, []);

  /** Called by the recording row while it is on screen. */
  const listen = useCallback(() => {
    const status = recorder.getStatus();
    levels.current.push(levelFromDecibels(status.metering));
    const seconds = status.durationMillis / 1000;
    if (seconds >= MAX_SECONDS && recording.current) {
      void finish();
      problem.current("A voice message can be up to 5 minutes. Send it, then record the next one.");
    }
    return { seconds, levels: levels.current };
  }, [finish, recorder]);

  // Android silences the microphone in the background, so what was said is kept for review.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => { if (next === "background" && running.current) void finish(); });
    return () => subscription.remove();
  }, [finish]);
  useEffect(() => () => {
    if (!recording.current) return;
    recording.current = false;
    keepScreenOn(false, "recording");
    void setAudioModeAsync(PLAYBACK_AUDIO_MODE).catch(() => undefined);
  }, []);

  return { phase, draft, start, finish, cancel, clear, listen };
}

export type VoiceRecorder = ReturnType<typeof useVoiceRecorder>;
