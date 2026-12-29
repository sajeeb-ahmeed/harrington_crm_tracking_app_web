import Feather from "@expo/vector-icons/Feather";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useUnreadTotal } from "../chat/unread";
import type { RootStackParamList } from "../navigation";
import { makeStyles, useTheme } from "../theme";
import { fonts } from "../theme/typography";

type RouteName = keyof Pick<RootStackParamList, "Home" | "Visits" | "Chat" | "Discover" | "Profile">;

const items: Array<{ route: RouteName; icon: keyof typeof Feather.glyphMap }> = [
  { route: "Home", icon: "home" },
  { route: "Visits", icon: "calendar" },
  { route: "Chat", icon: "message-circle" },
  { route: "Discover", icon: "book-open" },
  { route: "Profile", icon: "user" },
];

export function FieldBottomNav({ current }: { current: RouteName }) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();
  const bottomInset = Math.max(insets.bottom, 8);
  const unread = useUnreadTotal();
  const c = useTheme();
  const styles = useStyles();
  return (
    <View accessibilityRole="tablist" style={[styles.shell, { paddingBottom: bottomInset }]}>
      {items.map((item) => {
        const active = item.route === current;
        const count = item.route === "Chat" && !active ? unread : 0;
        return (
          <Pressable
            accessibilityLabel={`${item.route} tab${count ? `, ${count} unread` : ""}`}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            disabled={active}
            hitSlop={6}
            key={item.route}
            onPress={() => navigation.replace(item.route)}
            style={({ pressed }) => [styles.item, pressed && styles.pressed]}
          >
            <Feather color={active ? c.ink : c.muted} name={item.icon} size={22} />
            <Text allowFontScaling={false} style={[styles.label, active && styles.labelActive]}>{item.route}</Text>
            {count ? <View style={styles.count}><Text allowFontScaling={false} style={styles.countText}>{Math.min(99, count)}</Text></View> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  shell: { backgroundColor: c.bg, borderTopColor: c.line, borderTopWidth: 1, flexDirection: "row", paddingHorizontal: 6, paddingTop: 8 },
  item: { alignItems: "center", flex: 1, gap: 3, minHeight: 48 },
  pressed: { opacity: 0.6 },
  label: { color: c.muted, fontFamily: fonts.medium, fontSize: 12 },
  labelActive: { color: c.ink, fontFamily: fonts.semibold },
  count: { alignItems: "center", backgroundColor: c.fill, borderColor: c.bg, borderRadius: 11, borderWidth: 2, height: 22, justifyContent: "center", left: "50%", marginLeft: 3, minWidth: 22, paddingHorizontal: 4, position: "absolute", top: -6 },
  countText: { color: c.onFill, fontFamily: fonts.semibold, fontSize: 11 },
}));
