import { NativeModule, requireNativeModule } from "expo";

declare class DeviceAudioModule extends NativeModule<{}> {
  beginAudioCall(speaker: boolean): boolean;
  setSpeakerphone(speaker: boolean): boolean;
  endAudioCall(): boolean;
  startRingtone(): boolean;
  stopRingtone(): boolean;
  /** Missing in apps installed before 1.5.8. */
  setProximityScreenOff?(on: boolean): boolean;
}

export default requireNativeModule<DeviceAudioModule>("HarringtonDeviceAudio");
