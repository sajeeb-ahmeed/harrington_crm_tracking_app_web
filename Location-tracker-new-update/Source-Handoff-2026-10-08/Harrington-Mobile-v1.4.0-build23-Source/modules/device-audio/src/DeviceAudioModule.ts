import { NativeModule, requireNativeModule } from "expo";

declare class DeviceAudioModule extends NativeModule<{}> {
  beginAudioCall(speaker: boolean): boolean;
  setSpeakerphone(speaker: boolean): boolean;
  endAudioCall(): boolean;
  startRingtone(): boolean;
  stopRingtone(): boolean;
}

export default requireNativeModule<DeviceAudioModule>("HarringtonDeviceAudio");
