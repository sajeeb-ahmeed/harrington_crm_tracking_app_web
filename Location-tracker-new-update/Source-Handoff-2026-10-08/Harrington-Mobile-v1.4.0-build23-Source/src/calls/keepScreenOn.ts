import { requireOptionalNativeModule } from "expo";

type KeepAwakeModule = { activate(tag: string): Promise<void>; deactivate(tag: string): Promise<void> };

// Every Expo app carries this module.
const keepAwake = requireOptionalNativeModule<KeepAwakeModule>("ExpoKeepAwake");

export function keepScreenOn(on: boolean, reason = "call"): void {
  const tag = `harrington-${reason}`;
  void (on ? keepAwake?.activate(tag) : keepAwake?.deactivate(tag))?.catch(() => undefined);
}
