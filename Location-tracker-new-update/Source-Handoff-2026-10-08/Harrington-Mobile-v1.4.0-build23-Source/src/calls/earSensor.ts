import DeviceAudioModule from "../../modules/device-audio";

/**
 * Turns the screen off while the phone is at the ear and on again when it is
 * taken away. Apps installed before 1.5.8 have no such part and stay as they were.
 */
export function screenOffAtEar(on: boolean): void {
  try { DeviceAudioModule.setProximityScreenOff?.(on); } catch { /* The call goes on with the screen as it is. */ }
}
