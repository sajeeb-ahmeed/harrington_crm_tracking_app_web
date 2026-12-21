"use client";
import { BellRing } from "lucide-react";
import { useState } from "react";
import type { ModuleProps } from "./contracts";
import { trackingStatusLabel, type LocationEmployee } from "./location-workspace-model";

/** Shown for a checked-in employee who is not live, with a reminder button while Location is off. */
export function LocationOffBanner({ employee, api, notify }: Pick<ModuleProps, "api" | "notify"> & { employee: LocationEmployee }) {
  const [sending, setSending] = useState(false);
  if (!employee.attendance || employee.trackingHealth === "live") return null;
  const off = ["gps_disabled", "permission_denied"].includes(employee.trackingHealth || "");

  const remind = async () => {
    setSending(true);
    const { response, data } = await api("/api/tracking/remind", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ employeeId: employee.id }),
    });
    setSending(false);
    if (!response.ok) return notify("error", String(data.error || "Could not send the reminder."));
    if (data.popUp) notify("success", `Reminder sent to ${employee.name}'s phone.`);
    else notify("warning", `Saved in ${employee.name}'s app, but their phone cannot show pop-ups yet. Call them instead.`);
  };

  return <div className={`location-off-banner${off ? " off" : ""}`} role="status">
    <BellRing size={18} aria-hidden="true" />
    <span>
      <strong>{trackingStatusLabel(employee.trackingHealth, true, employee.attendance.locationOffNowMinutes)}</strong>
      <small>{employee.device?.notificationsEnabled === false
        ? "Notifications are blocked on this phone, so it cannot show reminders."
        : off
          ? `Work is not being recorded.${employee.device?.locationOffReminders ? ` ${employee.device.locationOffReminders} of 5 reminders shown.` : ""} The map shows the last known position.`
          : "No recent position, for example because the phone has no internet. The employee is not notified; recorded points arrive later."}</small>
    </span>
    {off && <button className="primary-button" type="button" onClick={() => void remind()} disabled={sending}>{sending ? "Sending…" : "Remind now"}</button>}
  </div>;
}
