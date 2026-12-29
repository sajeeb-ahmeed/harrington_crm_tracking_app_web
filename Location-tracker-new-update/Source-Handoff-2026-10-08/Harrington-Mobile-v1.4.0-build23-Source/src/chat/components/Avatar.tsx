import Feather from "@expo/vector-icons/Feather";
import { Text, View } from "react-native";
import { AuthenticatedImage } from "../../components/AuthenticatedImage";
import { makeStyles, useTheme } from "../../theme";
import { fonts } from "../../theme/typography";

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "H";

export function Avatar({ name, photoKey, group = false, online = false, size }: { name: string; photoKey?: string | null; group?: boolean; online?: boolean; size: number }) {
  const c = useTheme();
  const styles = useStyles();
  const round = { borderRadius: size / 2, height: size, width: size };
  const dot = Math.max(11, Math.round(size * 0.24));
  return (
    <View style={[styles.avatar, round]}>
      {group ? <Feather color={c.ink} name="users" size={size * 0.4} /> : <Text allowFontScaling={false} style={[styles.initials, { fontSize: size * 0.34 }]}>{initials(name)}</Text>}
      {photoKey ? <AuthenticatedImage cacheKey={photoKey} path={`/api/photos?key=${encodeURIComponent(photoKey)}`} style={[styles.photo, round]} /> : null}
      {online ? <View style={[styles.online, { borderRadius: dot / 2, height: dot, width: dot }]} /> : null}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  avatar: { alignItems: "center", backgroundColor: c.tint, justifyContent: "center" },
  initials: { color: c.ink, fontFamily: fonts.semibold },
  photo: { left: 0, position: "absolute", top: 0 },
  online: { backgroundColor: c.online, borderColor: c.bg, borderWidth: 2.5, bottom: -1, position: "absolute", right: -1 },
}));
