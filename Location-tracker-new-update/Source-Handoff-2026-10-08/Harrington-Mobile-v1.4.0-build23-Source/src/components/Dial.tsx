import { memo, type PropsWithChildren } from "react";
import { StyleSheet, Text, View } from "react-native";
import { makeStyles, useTheme } from "../theme";
import { fonts } from "../theme/typography";

const TICKS = 96;
export const TICKS_PER_HOUR = TICKS / 24;
const HOURS: Array<{ label: string; left: `${number}%`; top: `${number}%` }> = [
  { label: "12 AM", left: "50%", top: "14%" },
  { label: "6 AM", left: "85%", top: "50%" },
  { label: "12 PM", left: "50%", top: "86%" },
  { label: "6 PM", left: "15%", top: "50%" },
];

type Props = PropsWithChildren<{
  size: number;
  /** One letter per quarter of an hour, midnight first: "1" worked, "0" not. A text, so an unchanged day is not drawn again. */
  worked?: string;
  /** The quarter it is now. */
  now?: number | null;
  hours?: boolean;
  label?: string;
}>;

const Ring = memo(function Ring({ size, worked = "", now = null }: Pick<Props, "size" | "worked" | "now">) {
  const c = useTheme();
  const filled = c.dark ? c.ink : c.fill;
  return Array.from({ length: TICKS }, (_, index) => {
    const current = index === now;
    const width = current ? 4 : 3;
    const height = current ? 22 : 14;
    const turn = (index / TICKS) * 2 * Math.PI;
    const reach = size / 2 - height / 2;
    return (
      <View
        key={index}
        style={{
          backgroundColor: current ? c.now : worked[index] === "1" ? filled : c.tick,
          borderRadius: 2,
          height,
          left: size / 2 + reach * Math.sin(turn) - width / 2,
          position: "absolute",
          top: size / 2 - reach * Math.cos(turn) - height / 2,
          transform: [{ rotate: `${turn}rad` }],
          width,
        }}
      />
    );
  });
});

/** The whole day as a ring: midnight on top, noon at the bottom, the hours at work in colour. */
export function Dial({ size, worked, now, hours = false, label, children }: Props) {
  const styles = useStyles();
  return (
    <View accessibilityLabel={label} accessible={Boolean(label)} style={[styles.dial, { height: size, width: size }]}>
      <Ring now={now} size={size} worked={worked} />
      {hours ? HOURS.map((hour) => <View key={hour.label} pointerEvents="none" style={[styles.hour, { left: hour.left, top: hour.top }]}><Text allowFontScaling={false} style={styles.hourText}>{hour.label}</Text></View>) : null}
      <View style={styles.middle}>{children}</View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  dial: { alignSelf: "center" },
  hour: { alignItems: "center", height: 16, justifyContent: "center", marginLeft: -24, marginTop: -8, position: "absolute", width: 48 },
  hourText: { color: c.muted, fontFamily: fonts.regular, fontSize: 11.5 },
  middle: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
}));
