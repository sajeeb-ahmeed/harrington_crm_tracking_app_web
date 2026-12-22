import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { Platform } from "react-native";
import { showNativeIncomingCallFromPush } from "./nativeCalling";
import { wakeTrackingFromPush } from "../tracking/service";

const TASK_NAME = "harrington-incoming-call-push-v1";

if (!TaskManager.isTaskDefined(TASK_NAME)) {
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(TASK_NAME, async ({ data, error }) => {
    if (error || Platform.OS !== "android") return Notifications.BackgroundNotificationTaskResult.Failed;
    const raw = "data" in data ? data.data : undefined;
    let payload: Record<string, unknown> = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
    if (typeof raw?.dataString === "string") {
      try { payload = { ...payload, ...JSON.parse(raw.dataString) as Record<string, unknown> }; } catch { /* keep raw payload */ }
    }
    if (payload.type === "TRACKING_WAKE") {
      // The server heard nothing from this checked-in phone for a few minutes.
      await wakeTrackingFromPush();
      return Notifications.BackgroundNotificationTaskResult.NewData;
    }
    if (payload.type !== "CHAT_CALL_INCOMING") return Notifications.BackgroundNotificationTaskResult.NoData;
    const shown = await showNativeIncomingCallFromPush({
      callId: String(payload.callId || ""),
      callerName: String(payload.callerName || "Harrington colleague"),
      conversationId: String(payload.conversationId || ""),
      conversationType: String(payload.conversationType || "DIRECT"),
    });
    return shown ? Notifications.BackgroundNotificationTaskResult.NewData : Notifications.BackgroundNotificationTaskResult.Failed;
  });
}

export async function registerIncomingCallBackgroundTask(): Promise<void> {
  if (Platform.OS !== "android") return;
  if (await TaskManager.isTaskRegisteredAsync(TASK_NAME)) return;
  await Notifications.registerTaskAsync(TASK_NAME);
}
