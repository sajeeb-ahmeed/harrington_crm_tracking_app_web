import Feather from "@expo/vector-icons/Feather";
import type { PropsWithChildren } from "react";
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { makeStyles, useTheme } from "../../theme";
import { fonts } from "../../theme/typography";

export function ChatSheet({ visible, title, onClose, children }: PropsWithChildren<{ visible: boolean; title?: string; onClose: () => void }>) {
  const c = useTheme();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <Modal animationType="fade" navigationBarTranslucent onRequestClose={onClose} statusBarTranslucent transparent visible={visible}>
      {/* A field in the sheet stays above the keyboard. */}
      <KeyboardAvoidingView behavior="padding" style={styles.shade}>
        <Pressable accessibilityLabel="Close" onPress={onClose} style={StyleSheet.absoluteFill} />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
          <View style={styles.grip} />
          {title ? (
            <View style={styles.head}>
              <Text accessibilityRole="header" style={styles.title}>{title}</Text>
              <Pressable accessibilityLabel="Close" accessibilityRole="button" hitSlop={12} onPress={onClose}><Feather color={c.text} name="x" size={22} /></Pressable>
            </View>
          ) : null}
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const useStyles = makeStyles((c) => ({
  shade: { backgroundColor: c.scrim, flex: 1, justifyContent: "flex-end" },
  sheet: { backgroundColor: c.bg, borderTopLeftRadius: 26, borderTopRightRadius: 26, maxHeight: "80%", paddingHorizontal: 20, paddingTop: 10 },
  grip: { alignSelf: "center", backgroundColor: c.tick, borderRadius: 3, height: 5, marginBottom: 14, width: 38 },
  head: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", marginBottom: 14 },
  title: { color: c.text, fontFamily: fonts.semibold, fontSize: 19 },
}));
