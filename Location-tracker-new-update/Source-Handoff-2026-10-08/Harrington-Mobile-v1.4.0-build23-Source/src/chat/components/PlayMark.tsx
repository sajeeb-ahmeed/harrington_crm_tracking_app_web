import { StyleSheet, View } from "react-native";

/** Solid play and pause signs; the app's icon font only has outlines. */
export function PlayMark({ playing, color, size = 18 }: { playing: boolean; color: string; size?: number }) {
  if (playing) {
    const bar = { backgroundColor: color, borderRadius: 1.5, height: size * 0.9, width: size * 0.28 };
    return <View style={[styles.box, { gap: size * 0.2, height: size, width: size }]}><View style={bar} /><View style={bar} /></View>;
  }
  return (
    <View style={[styles.box, { height: size, width: size }]}>
      <View style={{ borderBottomColor: "transparent", borderBottomWidth: size * 0.5, borderLeftColor: color, borderLeftWidth: size * 0.82, borderTopColor: "transparent", borderTopWidth: size * 0.5, height: 0, marginLeft: size * 0.14, width: 0 }} />
    </View>
  );
}

const styles = StyleSheet.create({ box: { alignItems: "center", flexDirection: "row", justifyContent: "center" } });
