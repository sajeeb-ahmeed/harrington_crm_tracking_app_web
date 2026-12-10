import { SystemSetting } from "@/db/models";
import {
  businessBoundary,
  businessDateInZone,
  businessDayEnd,
  dateTimeInZone,
  DEFAULT_BUSINESS_TIME_ZONE,
  floorHourInZone,
  hourLabelInZone,
  validTimeZone,
} from "@/lib/domain/business-time-core";

export {
  businessBoundary,
  businessDateInZone,
  businessDayEnd,
  dateTimeInZone,
  DEFAULT_BUSINESS_TIME_ZONE,
  floorHourInZone,
  hourLabelInZone,
  validTimeZone,
};

export async function configuredBusinessTimeZone(): Promise<string> {
  const setting = await SystemSetting.findOne({ key: "system.timezone" }).lean();
  return validTimeZone(setting?.value);
}
