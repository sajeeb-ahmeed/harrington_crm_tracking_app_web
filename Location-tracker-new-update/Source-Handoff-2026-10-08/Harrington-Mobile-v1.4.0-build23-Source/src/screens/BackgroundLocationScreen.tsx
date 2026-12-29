import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import * as Location from "expo-location";
import { useCallback, useEffect, useState } from "react";
import { AppState, Text } from "react-native";
import { useReliability } from "../components/TrackingReliabilityCard";
import { Page, Row, SectionTitle } from "../components/ui";
import type { RootStackParamList } from "../navigation";
import { makeStyles } from "../theme";
import { fonts } from "../theme/typography";
import { openAppSettings, requestBatteryReliability } from "../tracking/nativeReliability";
import { ensureLocationServicesOn, getTrackingPermissions, requestTrackingPermissions, type PermissionResult } from "../tracking/permissions";

/** What the phone allows, one line each; a line that is not right can be tapped to put it right. */
export function BackgroundLocationScreen({ navigation }: NativeStackScreenProps<RootStackParamList, "BackgroundLocation">) {
  const { check, refresh, tip } = useReliability(true);
  const [permissions, setPermissions] = useState<PermissionResult | null>(null);
  const [busy, setBusy] = useState(false);
  const styles = useStyles();
  const read = useCallback(() => { refresh(); void getTrackingPermissions().then(setPermissions).catch(() => undefined); }, [refresh]);
  useEffect(() => {
    read();
    const subscription = AppState.addEventListener("change", (next) => { if (next === "active") read(); });
    return () => subscription.remove();
  }, [read]);

  const fix = (work: () => Promise<unknown>) => () => {
    if (busy) return;
    setBusy(true);
    void work().catch(() => undefined).finally(() => { setBusy(false); read(); });
  };
  const allowed = permissions?.foreground ? permissions.background ? "All the time" : "Only while open" : "Not allowed";
  return (
    <Page onBack={() => navigation.goBack()} title="Background location">
      <Text style={styles.body}>From check-in to check-out your work is recorded, also with the screen off. These settings make that possible.</Text>
      {permissions && check ? (
        <>
          <Row icon="map-pin" onPress={permissions.servicesEnabled ? undefined : fix(ensureLocationServicesOn)} title="Location" value={permissions.servicesEnabled ? "On" : "Off"} />
          <Row icon="shield" onPress={permissions.background ? undefined : fix(() => permissions.foreground ? Location.requestBackgroundPermissionsAsync() : requestTrackingPermissions())} title="Permission" value={allowed} />
          {check.closingOk ? null : <Row icon="phone" onPress={fix(openAppSettings)} title="Phone permission" value="Turn off" />}
          <Row icon="battery-charging" last onPress={check.batteryOk ? undefined : fix(() => requestBatteryReliability({ force: true }))} title="Run in background" value={check.batteryOk ? "Allowed" : "Limited"} />
          {tip ? (
            <>
              <SectionTitle>On this phone</SectionTitle>
              <Text style={styles.body}>{tip}</Text>
              <Row icon="settings" last onPress={fix(openAppSettings)} title="Open app settings" />
            </>
          ) : null}
        </>
      ) : null}
    </Page>
  );
}

const useStyles = makeStyles((c) => ({
  body: { color: c.muted, fontFamily: fonts.regular, fontSize: 15, lineHeight: 22, marginBottom: 8 },
}));
