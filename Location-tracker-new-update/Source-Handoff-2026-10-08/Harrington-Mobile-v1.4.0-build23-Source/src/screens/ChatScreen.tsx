import Feather from "@expo/vector-icons/Feather";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { apiJson, userFacingError } from "../api/client";
import { Avatar } from "../chat/components/Avatar";
import { ChatSheet } from "../chat/components/ChatSheet";
import { openOutbox } from "../chat/outbox";
import { useOnlineUsers } from "../chat/presence";
import { acquireChatSocket, releaseChatSocket } from "../chat/realtime";
import { ago } from "../chat/timeline";
import { setUnread } from "../chat/unread";
import type { ChatConversation, ChatPerson } from "../chat/types";
import { FieldBottomNav } from "../components/FieldBottomNav";
import { PrimaryButton, SectionTitle } from "../components/ui";
import type { RootStackParamList } from "../navigation";
import { useAppStore } from "../state/store";
import { readCache, writeCache } from "../storage/cache";
import { makeStyles, useTheme } from "../theme";
import { fonts } from "../theme/typography";

type SavedInbox = { conversations: ChatConversation[]; directory: ChatPerson[]; permissions: string[] };

const NO_INBOX: SavedInbox = { conversations: [], directory: [], permissions: [] };

function preview(conversation: ChatConversation, accountId?: string): { icon: keyof typeof Feather.glyphMap | null; text: string } {
  const last = conversation.lastMessage;
  if (!last) return { icon: null, text: conversation.type === "GROUP" ? `${conversation.members?.length || 0} members` : "Say hello" };
  const mine = last.senderId === accountId;
  if (last.kind === "CALL") return last.call?.status === "MISSED" ? { icon: "phone-missed", text: mine ? "No answer" : "Missed call" } : { icon: "phone", text: "Audio call" };
  const own = mine ? "You: " : "";
  return last.text ? { icon: null, text: `${own}${last.text}` } : { icon: null, text: `${own}Photo or voice message` };
}

export function ChatScreen() {
  const c = useTheme();
  const styles = useStyles();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const accountId = useAppStore((state) => state.account?.id);
  const cacheKey = `chat:inbox:${accountId}`;
  // What was here last time shows at once; the server's answer replaces it.
  const [inbox, setInbox] = useState<SavedInbox>(() => ({ ...NO_INBOX, ...readCache<SavedInbox>(cacheKey) }));
  const { conversations, directory, permissions } = inbox;
  const [loaded, setLoaded] = useState(conversations.length > 0);
  const onlineUserIds = useOnlineUsers((state) => state.ids);
  const [query, setQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [groupVisible, setGroupVisible] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [groupMemberIds, setGroupMemberIds] = useState<string[]>([]);
  const [groupBusy, setGroupBusy] = useState(false);

  const loadConversations = useCallback(async () => {
    const result = await apiJson<{ conversations: ChatConversation[] }>("/api/chat?page=1&limit=100");
    setInbox((current) => ({ ...current, conversations: result.conversations || [] }));
    setUnread(result.conversations || []);
  }, []);

  const load = useCallback(async () => {
    try {
      await Promise.all([
        loadConversations(),
        apiJson<{ users: ChatPerson[] }>("/api/chat?mode=directory").then((result) => setInbox((current) => ({ ...current, directory: result.users || [] }))),
        apiJson<{ profile: { permissions?: string[] } }>("/api/profile").then((result) => setInbox((current) => ({ ...current, permissions: result.profile.permissions || [] }))),
      ]);
      setError("");
    } catch (reason) {
      setError(userFacingError(reason, "Chats could not be loaded. Pull down to try again."));
    } finally {
      setLoaded(true);
      setRefreshing(false);
    }
  }, [loadConversations]);

  useFocusEffect(useCallback(() => { openOutbox(); void load(); }, [load]));
  useEffect(() => { if (accountId && loaded) writeCache(cacheKey, inbox); }, [accountId, cacheKey, inbox, loaded]);

  useEffect(() => {
    let socket;
    try { socket = acquireChatSocket(); } catch { return; }
    const update = () => void loadConversations().catch(() => undefined);
    socket.on("connect", update);
    socket.on("connect", openOutbox);
    socket.on("message:new", update);
    socket.on("conversation:updated", update);
    return () => {
      socket.off("connect", update);
      socket.off("connect", openOutbox);
      socket.off("message:new", update);
      socket.off("conversation:updated", update);
      releaseChatSocket();
    };
  }, [loadConversations]);

  const word = query.trim().toLowerCase();
  const nameOf = useCallback((conversation: ChatConversation) => conversation.name || conversation.members?.filter((member) => member.id !== accountId).map((member) => member.name).join(", ") || "Direct chat", [accountId]);
  const shown = useMemo(() => word ? conversations.filter((conversation) => nameOf(conversation).toLowerCase().includes(word)) : conversations, [conversations, nameOf, word]);
  // Colleagues there is no chat with yet; those who are online come first.
  const people = useMemo(() => {
    const known = new Set(conversations.filter((conversation) => conversation.type === "DIRECT").flatMap((conversation) => conversation.members?.map((member) => member.id) ?? []));
    return directory
      .filter((person) => !known.has(person.id) && (!word || person.name.toLowerCase().includes(word)))
      .sort((left, right) => Number(onlineUserIds.has(right.id)) - Number(onlineUserIds.has(left.id)));
  }, [conversations, directory, onlineUserIds, word]);

  const openConversation = (conversation: ChatConversation) => navigation.navigate("ChatRoom", { conversation });

  const startDirect = async (person: ChatPerson) => {
    const known = conversations.find((conversation) => conversation.type === "DIRECT" && conversation.members?.some((member) => member.id === person.id));
    if (known) { openConversation(known); return; }
    try {
      const result = await apiJson<{ conversation: ChatConversation }>("/api/chat", { method: "POST", body: JSON.stringify({ action: "CREATE_DIRECT", targetUserId: person.id }) });
      openConversation({ ...result.conversation, members: [person], unread: 0 });
    } catch (reason) {
      setError(userFacingError(reason, "This chat could not be opened."));
    }
  };

  const createGroup = async () => {
    setGroupBusy(true);
    try {
      const result = await apiJson<{ conversation: ChatConversation }>("/api/chat", { method: "POST", body: JSON.stringify({ action: "CREATE_GROUP", name: groupName.trim(), memberIds: groupMemberIds }) });
      setGroupVisible(false);
      setGroupName("");
      setGroupMemberIds([]);
      openConversation({ ...result.conversation, members: directory.filter((person) => groupMemberIds.includes(person.id)), unread: 0 });
    } catch (reason) {
      setGroupVisible(false);
      setError(userFacingError(reason, "The group could not be created."));
    } finally {
      setGroupBusy(false);
    }
  };
  const groupReady = Boolean(groupName.trim()) && groupMemberIds.length > 0 && !groupBusy;

  return (
    <SafeAreaView edges={["top", "left", "right"]} style={styles.safe}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>Chats</Text>
        {permissions.includes("chat.group.create") ? <Pressable accessibilityLabel="New group" accessibilityRole="button" hitSlop={8} onPress={() => setGroupVisible(true)} style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}><Feather color={c.text} name="edit" size={22} /></Pressable> : null}
      </View>
      <View style={styles.search}>
        <Feather color={c.muted} name="search" size={18} />
        <TextInput accessibilityLabel="Search people and chats" onChangeText={setQuery} placeholder="Search" placeholderTextColor={c.muted} style={styles.searchInput} value={query} />
        {query ? <Pressable accessibilityLabel="Clear search" accessibilityRole="button" hitSlop={10} onPress={() => setQuery("")}><Feather color={c.muted} name="x" size={18} /></Pressable> : null}
      </View>

      <FlatList
        contentContainerStyle={styles.list}
        data={shown}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(conversation) => conversation.id}
        ListEmptyComponent={!loaded ? <ActivityIndicator color={c.ink} style={styles.loader} />
          : people.length ? null : <View style={styles.empty}><Text style={styles.emptyTitle}>{word ? "No one found" : "No chats yet"}</Text>{word ? <Text style={styles.emptyBody}>Try another name.</Text> : null}</View>}
        ListFooterComponent={people.length ? (
          <>
            <SectionTitle>{word ? "Start a chat" : "Colleagues"}</SectionTitle>
            {people.map((person) => (
              <Pressable accessibilityLabel={`Message ${person.name}`} accessibilityRole="button" key={person.id} onPress={() => void startDirect(person)} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
                <Avatar name={person.name} online={onlineUserIds.has(person.id)} photoKey={person.photoKey} size={52} />
                <View style={styles.copy}>
                  <Text numberOfLines={1} style={styles.name}>{person.name}</Text>
                  {person.designation ? <Text numberOfLines={1} style={styles.preview}>{person.designation}</Text> : null}
                </View>
              </Pressable>
            ))}
          </>
        ) : null}
        ListHeaderComponent={error ? <Text style={styles.error}>{error}</Text> : null}
        refreshControl={<RefreshControl onRefresh={() => { setRefreshing(true); void load(); }} colors={[c.ink]} progressBackgroundColor={c.raised} refreshing={refreshing} />}
        renderItem={({ item }) => {
          const name = nameOf(item);
          const peer = item.type === "DIRECT" ? item.members?.find((member) => member.id !== accountId) : null;
          const last = preview(item, accountId);
          const unread = item.unread > 0;
          const when = ago(item.lastMessage?.createdAt || item.lastMessageAt);
          return (
            <Pressable accessibilityLabel={`${name}. ${last.text}${unread ? `. ${item.unread} unread` : ""}`} accessibilityRole="button" onPress={() => openConversation(item)} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
              <Avatar group={item.type === "GROUP"} name={name} online={Boolean(peer && onlineUserIds.has(peer.id))} photoKey={peer?.photoKey} size={52} />
              <View style={styles.copy}>
                <Text numberOfLines={1} style={[styles.name, unread && styles.nameUnread]}>{name}</Text>
                <View style={styles.previewBox}>
                  {last.icon ? <Feather color={unread ? c.text : c.muted} name={last.icon} size={13} /> : null}
                  <Text numberOfLines={1} style={[styles.preview, unread && styles.previewUnread]}>{last.text}</Text>
                </View>
              </View>
              <View style={styles.side}>
                <Text style={styles.when}>{when}</Text>
                {unread ? <View style={styles.unread}><Text allowFontScaling={false} style={styles.unreadText}>{Math.min(99, item.unread)}</Text></View> : <View style={styles.read} />}
              </View>
            </Pressable>
          );
        }}
        showsVerticalScrollIndicator={false}
      />
      <FieldBottomNav current="Chat" />

      <ChatSheet onClose={() => setGroupVisible(false)} title="New group" visible={groupVisible}>
        <TextInput accessibilityLabel="Group name" maxLength={120} onChangeText={setGroupName} placeholder="Group name" placeholderTextColor={c.muted} style={styles.groupInput} value={groupName} />
        <ScrollView keyboardShouldPersistTaps="handled" style={styles.members}>
          {directory.map((person) => {
            const chosen = groupMemberIds.includes(person.id);
            return (
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: chosen }} key={person.id} onPress={() => setGroupMemberIds((current) => chosen ? current.filter((id) => id !== person.id) : [...current, person.id])} style={({ pressed }) => [styles.member, pressed && styles.pressed]}>
                <Avatar name={person.name} photoKey={person.photoKey} size={42} />
                <View style={styles.memberCopy}><Text numberOfLines={1} style={styles.memberName}>{person.name}</Text>{person.designation ? <Text numberOfLines={1} style={styles.preview}>{person.designation}</Text> : null}</View>
                <View style={[styles.box, chosen && styles.boxChosen]}>{chosen ? <Feather color={c.onFill} name="check" size={15} /> : null}</View>
              </Pressable>
            );
          })}
        </ScrollView>
        <PrimaryButton disabled={!groupReady} label={groupMemberIds.length ? `Create group (${groupMemberIds.length})` : "Create group"} loading={groupBusy} onPress={() => void createGroup()} />
      </ChatSheet>
    </SafeAreaView>
  );
}

const useStyles = makeStyles((c) => ({
  safe: { backgroundColor: c.bg, flex: 1 },
  header: { alignItems: "center", flexDirection: "row", height: 60, justifyContent: "space-between", paddingHorizontal: 20 },
  title: { color: c.text, fontFamily: fonts.semibold, fontSize: 28, letterSpacing: -0.4 },
  headerButton: { alignItems: "center", height: 44, justifyContent: "center", marginRight: -11, width: 44 },
  search: { alignItems: "center", backgroundColor: c.surface, borderRadius: 14, flexDirection: "row", gap: 10, marginBottom: 6, marginHorizontal: 20, paddingHorizontal: 14 },
  searchInput: { color: c.text, flex: 1, fontFamily: fonts.regular, fontSize: 15, minHeight: 44, paddingVertical: 0 },
  list: { flexGrow: 1, paddingBottom: 16, paddingHorizontal: 20 },
  error: { color: c.muted, fontFamily: fonts.regular, fontSize: 13.5, lineHeight: 20, paddingVertical: 8 },
  row: { alignItems: "center", flexDirection: "row", gap: 14, minHeight: 72, paddingVertical: 10 },
  copy: { flex: 1 },
  name: { color: c.text, fontFamily: fonts.medium, fontSize: 16, lineHeight: 22 },
  nameUnread: { fontFamily: fonts.bold },
  previewBox: { alignItems: "center", flexDirection: "row", gap: 6 },
  preview: { color: c.muted, flexShrink: 1, fontFamily: fonts.regular, fontSize: 14.5, lineHeight: 20 },
  previewUnread: { color: c.text, fontFamily: fonts.medium },
  side: { alignItems: "flex-end", gap: 5 },
  when: { color: c.muted, fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  unread: { alignItems: "center", backgroundColor: c.fill, borderRadius: 10, height: 20, justifyContent: "center", minWidth: 20, paddingHorizontal: 6 },
  unreadText: { color: c.onFill, fontFamily: fonts.semibold, fontSize: 11.5 },
  read: { height: 20 },
  loader: { marginTop: 60 },
  empty: { alignItems: "center", gap: 4, paddingTop: 70 },
  emptyTitle: { color: c.text, fontFamily: fonts.semibold, fontSize: 17 },
  emptyBody: { color: c.muted, fontFamily: fonts.regular, fontSize: 15 },
  pressed: { opacity: 0.6 },
  groupInput: { backgroundColor: c.surface, borderRadius: 14, color: c.text, fontFamily: fonts.regular, fontSize: 15.5, minHeight: 54, paddingHorizontal: 16 },
  members: { flexGrow: 0, marginVertical: 8, maxHeight: 330 },
  member: { alignItems: "center", flexDirection: "row", gap: 14, minHeight: 64 },
  memberCopy: { flex: 1 },
  memberName: { color: c.text, fontFamily: fonts.medium, fontSize: 15.5, lineHeight: 22 },
  box: { alignItems: "center", borderColor: c.tick, borderRadius: 12, borderWidth: 2, height: 24, justifyContent: "center", width: 24 },
  boxChosen: { backgroundColor: c.fill, borderColor: c.fill },
}));
