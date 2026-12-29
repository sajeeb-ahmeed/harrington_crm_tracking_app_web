import Feather from "@expo/vector-icons/Feather";
import { useEffect, useRef, useState } from "react";
import { Animated, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { makeStyles, useTheme } from "../../theme";
import { fonts } from "../../theme/typography";
import type { ChatMessage } from "../types";
import { BubbleBody, type Place } from "./MessageBubble";

/** The server accepts the same row (lib/domain/chat-reactions.ts). */
export const REACTIONS = ["❤️", "😂", "😮", "😢", "👍", "🙏"] as const;
export type MenuItem = { icon: keyof typeof Feather.glyphMap; label: string; onPress: () => void; danger?: boolean };

const BAR = 54;
const GAP = 10;
const ITEM = 50;
const HEAD = 38;

function Emoji({ emoji, order, chosen, onPress }: { emoji: string; order: number; chosen: boolean; onPress: () => void }) {
  const styles = useStyles();
  const grow = useRef(new Animated.Value(0)).current;
  useEffect(() => { Animated.spring(grow, { bounciness: 12, delay: 30 + order * 26, speed: 18, toValue: 1, useNativeDriver: true }).start(); }, [grow, order]);
  return (
    <Pressable accessibilityLabel={`React with ${emoji}`} accessibilityRole="button" accessibilityState={{ selected: chosen }} onPress={onPress} style={({ pressed }) => [styles.emoji, chosen && styles.chosen, pressed && styles.emojiPressed]}>
      <Animated.Text allowFontScaling={false} style={[styles.emojiText, { transform: [{ scale: grow }] }]}>{emoji}</Animated.Text>
    </Pressable>
  );
}

/** Long press: the message stays bright where it is, its reactions above and what can be done below. */
export function MessageMenu({ target, accountId, note, items, reaction, onReact, onClose }: {
  target: { message: ChatMessage; place: Place; parent: ChatMessage | null } | null;
  accountId: string;
  note: string;
  items: MenuItem[];
  reaction: string | null;
  onReact: ((emoji: string) => void) | null;
  onClose: () => void;
}) {
  return (
    <Modal animationType="fade" navigationBarTranslucent onRequestClose={onClose} statusBarTranslucent transparent visible={Boolean(target)}>
      {target ? <Open accountId={accountId} items={items} note={note} onClose={onClose} onReact={onReact} reaction={reaction} target={target} /> : null}
    </Modal>
  );
}

function Open({ target, accountId, note, items, reaction, onReact, onClose }: { target: { message: ChatMessage; place: Place; parent: ChatMessage | null }; accountId: string; note: string; items: MenuItem[]; reaction: string | null; onReact: ((emoji: string) => void) | null; onClose: () => void }) {
  const c = useTheme();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const [height, setHeight] = useState(0);
  const move = useRef(new Animated.Value(0)).current;
  useEffect(() => { if (height) Animated.spring(move, { bounciness: 4, speed: 18, toValue: 1, useNativeDriver: true }).start(); }, [height, move]);

  const { place, message, parent } = target;
  const mine = message.senderId === accountId;
  const highest = insets.top + 12 + (onReact ? BAR + GAP : 0);
  const lowest = height - insets.bottom - 16 - items.length * ITEM - HEAD - GAP;
  const shown = Math.min(place.height, Math.max(60, lowest - highest));
  const top = Math.max(highest, Math.min(place.y, lowest - shown));
  const side = mine ? styles.right : { left: place.x };
  const rise = { opacity: move, transform: [{ scale: move.interpolate({ inputRange: [0, 1], outputRange: [0.86, 1] }) }] };
  return (
    <View onLayout={(event) => setHeight(event.nativeEvent.layout.height)} style={styles.fill}>
      <Pressable accessibilityLabel="Close" onPress={onClose} style={styles.shade} />
      {height ? (
        <>
          <Animated.View pointerEvents="none" style={[styles.message, { height: shown, left: Math.floor(place.x), top, transform: [{ translateY: move.interpolate({ inputRange: [0, 1], outputRange: [place.y - top, 0] }) }], width: Math.ceil(place.width) + 1 }]}><BubbleBody accountId={accountId} item={message} mine={mine} parent={parent} /></Animated.View>
          {onReact ? <Animated.View style={[styles.bar, side, { top: top - BAR - GAP }, rise]}>{REACTIONS.map((emoji, order) => <Emoji chosen={reaction === emoji} emoji={emoji} key={emoji} onPress={() => onReact(emoji)} order={order} />)}</Animated.View> : null}
          <Animated.View style={[styles.menu, side, { top: top + shown + GAP }, rise]}>
            <Text numberOfLines={1} style={styles.note}>{note}</Text>
            {items.map((item, index) => (
              <Pressable accessibilityRole="button" key={item.label} onPress={item.onPress} style={({ pressed }) => [styles.item, index > 0 && styles.itemNext, pressed && styles.itemPressed]}>
                <Text style={[styles.itemText, item.danger && styles.danger]}>{item.label}</Text>
                <Feather color={item.danger ? c.danger : c.text} name={item.icon} size={19} />
              </Pressable>
            ))}
          </Animated.View>
        </>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  fill: { flex: 1 },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: c.scrim },
  message: { overflow: "hidden", position: "absolute" },
  right: { right: 14 },
  bar: { alignItems: "center", backgroundColor: c.raised, borderRadius: BAR / 2, flexDirection: "row", height: BAR, paddingHorizontal: 6, position: "absolute" },
  emoji: { alignItems: "center", borderRadius: 22, height: 44, justifyContent: "center", width: 45 },
  chosen: { backgroundColor: c.tint },
  emojiPressed: { transform: [{ scale: 1.25 }] },
  emojiText: { fontSize: 26, lineHeight: 35 },
  menu: { backgroundColor: c.raised, borderRadius: 18, overflow: "hidden", paddingBottom: 4, position: "absolute", width: 218 },
  note: { color: c.muted, fontFamily: fonts.regular, fontSize: 13, height: HEAD, lineHeight: 40, paddingHorizontal: 18 },
  item: { alignItems: "center", flexDirection: "row", height: ITEM, justifyContent: "space-between", paddingHorizontal: 18 },
  itemNext: { borderTopColor: c.line, borderTopWidth: 1 },
  itemPressed: { backgroundColor: c.tint },
  itemText: { color: c.text, fontFamily: fonts.medium, fontSize: 15 },
  danger: { color: c.danger },
}));
