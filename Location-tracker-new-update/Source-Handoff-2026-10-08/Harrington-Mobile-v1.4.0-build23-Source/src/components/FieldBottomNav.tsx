import Feather from "@expo/vector-icons/Feather";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { RootStackParamList } from "../navigation";
import { fonts } from "../theme/typography";

type RouteName = keyof Pick<RootStackParamList, "Home" | "Visits" | "Chat" | "Discover" | "Profile">;

const items: Array<{ route: RouteName; label: string; icon: keyof typeof Feather.glyphMap }> = [
  { route: "Home", label: "Home", icon: "home" },
  { route: "Visits", label: "Visits", icon: "calendar" },
  { route: "Chat", label: "Chat", icon: "message-circle" },
  { route: "Discover", label: "Discover", icon: "book-open" },
  { route: "Profile", label: "Profile", icon: "user" },
];

export function FieldBottomNav({ current }: { current: RouteName }) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();
  const bottomInset = Math.max(insets.bottom, 8);

  return (
    <View
      accessibilityRole="tablist"
      style={[styles.shell, { minHeight: 60 + bottomInset, paddingBottom: bottomInset }]}
    >
      {items.map((item) => {
        const active = item.route === current;
        return (
          <Pressable
            accessibilityLabel={`${item.label} tab`}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            disabled={active}
            hitSlop={6}
            key={item.route}
            onPress={() => navigation.replace(item.route)}
            style={({ pressed }) => [styles.item, pressed && styles.pressed]}
          >
            <View style={[styles.iconShell, active && styles.iconShellActive]}>
              <Feather color={active ? "#E3BF78" : "#7E8D87"} name={item.icon} size={19} />
            </View>
            <Text style={[styles.label, active && styles.labelActive]}>{item.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  shell: {
    alignItems: "center",
    backgroundColor: "#07120F",
    borderTopColor: "rgba(216,178,106,0.20)",
    borderTopWidth: 1,
    elevation: 5,
    flexDirection: "row",
    paddingHorizontal: 8,
    paddingTop: 5,
    shadowColor: "#000000",
    shadowOffset: { height: -5, width: 0 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
  },
  item: { alignItems: "center", flex: 1, gap: 2, justifyContent: "center", minHeight: 58 },
  pressed: { opacity: 0.62 },
  iconShell: { alignItems: "center", borderRadius: 11, height: 28, justifyContent: "center", width: 38 },
  iconShellActive: { backgroundColor: "rgba(216,178,106,0.12)", borderColor: "rgba(216,178,106,0.25)", borderWidth: 1 },
  label: { color: "#8F9D97", fontFamily: fonts.medium, fontSize: 10 },
  labelActive: { color: "#E3BF78", fontFamily: fonts.bold },
});
