import { NativeModule, registerWebModule } from "expo";

class DeviceAudioModule extends NativeModule<{}> {
  beginAudioCall(): boolean { return false; }
  setSpeakerphone(): boolean { return false; }
  endAudioCall(): boolean { return false; }
  startRingtone(): boolean { return false; }
  stopRingtone(): boolean { return false; }
}

export default registerWebModule(DeviceAudioModule, "HarringtonDeviceAudio");
