import Feather from "@expo/vector-icons/Feather";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, Text, TextInput, useWindowDimensions, View } from "react-native";
import { apiJson, userFacingError } from "../../api/client";
import { readCache } from "../../storage/cache";
import { makeStyles, useTheme } from "../../theme";
import { fonts } from "../../theme/typography";
import { forwardMessage, forwardTargets, type ForwardTarget } from "../forward";
import type { ChatConversation, ChatMessage, ChatPerson } from "../types";
import { Avatar } from "./Avatar";
import { ChatSheet } from "./ChatSheet";

type People = { conversations: ChatConversation[]; directory: ChatPerson[] };

/** Everyone a message can go to, each with their own Send button. */
export function ForwardSheet({ message, accountId, onClose, onProblem }: { message: ChatMessage | null; accountId: string; onClose: () => void; onProblem: (message: string) => void }) {
  const c = useTheme();
  const styles = useStyles();
  const { height } = useWindowDimensions();
  const [people, setPeople] = useState<People>({ conversations: [], directory: [] });
  const [loading, setLoading] = useState(false);
  const [word, setWord] = useState("");
  const [state, setState] = useState<Record<string, "sending" | "sent">>({});

  useEffect(() => {
    if (!message) return;
    let current = true;
    setWord("");
    setState({});
    // The chat list's saved copy shows at once; the server's answer replaces it.
    const saved = readCache<Partial<People>>(`chat:inbox:${accountId}`);
    if (saved) setPeople({ conversations: saved.conversations ?? [], directory: saved.directory ?? [] });
    setLoading(true);
    void Promise.all([apiJson<{ conversations: ChatConversation[] }>("/api/chat?page=1&limit=100"), apiJson<{ users: ChatPerson[] }>("/api/chat?mode=directory")])
      .then(([chats, directory]) => { if (current) setPeople({ conversations: chats.conversations || [], directory: directory.users || [] }); })
      .catch(() => undefined)
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [accountId, message]);

  const targets = useMemo(() => forwardTargets(people.conversations, people.directory, accountId, word), [accountId, people, word]);
  const send = async (target: ForwardTarget) => {
    if (!message || state[target.key]) return;
    setState((now) => ({ ...now, [target.key]: "sending" }));
    try {
      await forwardMessage(message, target, accountId);
      setState((now) => ({ ...now, [target.key]: "sent" }));
    } catch (reason) {
      setState(({ [target.key]: _failed, ...rest }) => rest);
      onClose();
      onProblem(userFacingError(reason, "The message could not be forwarded. Check the internet and try again."));
    }
  };

  return (
    <ChatSheet onClose={onClose} title="Forward to" visible={Boolean(message)}>
      <View style={styles.search}>
        <Feather color={c.muted} name="search" size={18} />
        <TextInput accessibilityLabel="Search people" onChangeText={setWord} placeholder="Search people" placeholderTextColor={c.muted} style={styles.input} value={word} />
      </View>
      <FlatList
        data={targets}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(target) => target.key}
        ListEmptyComponent={loading ? <ActivityIndicator color={c.ink} style={styles.empty} /> : <Text style={[styles.note, styles.empty]}>No one found.</Text>}
        renderItem={({ item }) => {
          const now = state[item.key];
          return (
            <View style={styles.row}>
              <Avatar group={item.group} name={item.name} photoKey={item.photoKey} size={46} />
              <View style={styles.copy}><Text numberOfLines={1} style={styles.name}>{item.name}</Text>{item.note ? <Text numberOfLines={1} style={styles.note}>{item.note}</Text> : null}</View>
              <Pressable accessibilityLabel={`${now === "sent" ? "Sent" : "Send"} to ${item.name}`} accessibilityRole="button" disabled={Boolean(now)} hitSlop={6} onPress={() => void send(item)} style={({ pressed }) => [styles.send, now && styles.sent, pressed && styles.pressed]}>
                {now === "sending" ? <ActivityIndicator color={c.ink} size="small" /> : <Text style={[styles.sendText, now && styles.sentText]}>{now ? "Sent" : "Send"}</Text>}
              </Pressable>
            </View>
          );
        }}
        style={{ height: height * 0.46 }}
      />
    </ChatSheet>
  );
}

const useStyles = makeStyles((c) => ({
  search: { alignItems: "center", backgroundColor: c.surface, borderRadius: 14, flexDirection: "row", gap: 10, marginBottom: 6, paddingHorizontal: 14 },
  input: { color: c.text, flex: 1, fontFamily: fonts.regular, fontSize: 15, minHeight: 44, paddingVertical: 0 },
  row: { alignItems: "center", flexDirection: "row", gap: 14, minHeight: 64 },
  copy: { flex: 1 },
  name: { color: c.text, fontFamily: fonts.medium, fontSize: 15.5, lineHeight: 22 },
  note: { color: c.muted, fontFamily: fonts.regular, fontSize: 13.5, lineHeight: 19 },
  empty: { alignSelf: "center", marginTop: 34 },
  send: { alignItems: "center", backgroundColor: c.fill, borderRadius: 11, height: 36, justifyContent: "center", minWidth: 70, paddingHorizontal: 14 },
  sendText: { color: c.onFill, fontFamily: fonts.semibold, fontSize: 14 },
  sent: { backgroundColor: c.tint },
  sentText: { color: c.ink },
  pressed: { opacity: 0.7 },
}));
