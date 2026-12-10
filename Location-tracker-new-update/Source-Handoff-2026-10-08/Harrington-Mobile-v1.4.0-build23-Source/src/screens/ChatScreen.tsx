import Feather from "@expo/vector-icons/Feather";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { apiJson, userFacingError } from "../api/client";
import { acquireChatSocket, releaseChatSocket } from "../chat/realtime";
import type { ChatConversation, ChatMessage, ChatPagination, ChatPerson } from "../chat/types";
import { AuthenticatedImage } from "../components/AuthenticatedImage";
import { FieldBottomNav } from "../components/FieldBottomNav";
import type { RootStackParamList } from "../navigation";
import { useAppStore } from "../state/store";
import { fonts } from "../theme/typography";
import { readCache, writeCache } from "../storage/cache";

type ConversationResponse = { conversations: ChatConversation[]; pagination: ChatPagination };
type DirectoryResponse = { users: ChatPerson[] };
type ProfileResponse = { profile: { permissions?: string[] } };

const personInitials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "HF";
const timeLabel = (value?: string | null) => value ? new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";

export function ChatScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const account = useAppStore((state) => state.account);
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [directory, setDirectory] = useState<ChatPerson[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());
  const [permissions, setPermissions] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState("");
  const [groupVisible, setGroupVisible] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [groupMemberIds, setGroupMemberIds] = useState<string[]>([]);
  const [groupBusy, setGroupBusy] = useState(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError("");
    try {
      const [conversationResult, directoryResult, profileResult] = await Promise.all([
        apiJson<ConversationResponse>("/api/chat?page=1&limit=100"),
        apiJson<DirectoryResponse>("/api/chat?mode=directory"),
        apiJson<ProfileResponse>("/api/profile"),
      ]);
      setConversations(conversationResult.conversations || []);
      setDirectory(directoryResult.users || []);
      setPermissions(profileResult.profile.permissions || []);
      writeCache("chat:inbox", { conversations: conversationResult.conversations || [], directory: directoryResult.users || [], permissions: profileResult.profile.permissions || [] });
    } catch (reason) {
      const cached = readCache<{ conversations: ChatConversation[]; directory: ChatPerson[]; permissions: string[] }>("chat:inbox");
      if (cached) {
        setConversations(cached.conversations || []);
        setDirectory(cached.directory || []);
        setPermissions(cached.permissions || []);
        setError("Showing saved conversations. New updates will sync automatically.");
      } else setError(userFacingError(reason, "Chats could not be loaded. Pull down to try again."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void load();
    return undefined;
  }, [load]));

  useEffect(() => {
    let socket;
    try {
      socket = acquireChatSocket();
    } catch (reason) {
      setError(userFacingError(reason, "Live chat is reconnecting."));
      return;
    }
    const onConnect = () => { setConnected(true); void load(true); };
    const onDisconnect = () => setConnected(false);
    const onMessage = (_message: ChatMessage) => void load(true);
    const onConversation = () => void load(true);
    const onSnapshot = (payload: { userIds?: string[] }) => setOnlineUserIds(new Set((payload.userIds || []).map(String)));
    const onPresence = (payload: { userId?: string; online?: boolean }) => {
      if (!payload.userId) return;
      setOnlineUserIds((current) => {
        const next = new Set(current);
        if (payload.online) next.add(String(payload.userId)); else next.delete(String(payload.userId));
        return next;
      });
    };
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("message:new", onMessage);
    socket.on("conversation:updated", onConversation);
    socket.on("presence:snapshot", onSnapshot);
    socket.on("presence:update", onPresence);
    setConnected(socket.connected);
    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("message:new", onMessage);
      socket.off("conversation:updated", onConversation);
      socket.off("presence:snapshot", onSnapshot);
      socket.off("presence:update", onPresence);
      releaseChatSocket();
    };
  }, [load]);

  const filteredConversations = useMemo(() => conversations.filter((conversation) => {
    const name = conversation.name || conversation.members?.filter((member) => member.id !== account?.id).map((member) => member.name).join(", ") || "Direct chat";
    return name.toLowerCase().includes(query.trim().toLowerCase());
  }), [account?.id, conversations, query]);

  const openConversation = (conversation: ChatConversation) => navigation.navigate("ChatRoom", { conversation });

  const startDirect = async (person: ChatPerson) => {
    setError("");
    try {
      const result = await apiJson<{ conversation: ChatConversation }>("/api/chat", {
        method: "POST",
        body: JSON.stringify({ action: "CREATE_DIRECT", targetUserId: person.id }),
      });
      const conversation = { ...result.conversation, members: [person], unread: 0 };
      await load(true);
      openConversation(conversation);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Direct chat could not be opened.");
    }
  };

  const toggleGroupMember = (personId: string) => setGroupMemberIds((current) => current.includes(personId)
    ? current.filter((id) => id !== personId)
    : [...current, personId]);

  const createGroup = async () => {
    if (!groupName.trim() || groupMemberIds.length === 0) {
      setError("Enter a group name and select at least one colleague.");
      return;
    }
    setGroupBusy(true);
    setError("");
    try {
      const result = await apiJson<{ conversation: ChatConversation }>("/api/chat", {
        method: "POST",
        body: JSON.stringify({ action: "CREATE_GROUP", name: groupName.trim(), memberIds: groupMemberIds }),
      });
      const members = directory.filter((person) => groupMemberIds.includes(person.id));
      const conversation = { ...result.conversation, members, unread: 0 };
      setGroupVisible(false);
      setGroupName("");
      setGroupMemberIds([]);
      await load(true);
      openConversation(conversation);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Group chat could not be created.");
    } finally {
      setGroupBusy(false);
    }
  };

  const canCreateGroup = permissions.includes("chat.group.create");
  return (
    <SafeAreaView edges={["top", "left", "right"]} style={styles.safe}>
      <View style={styles.shell}>
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} tintColor="#D8B26A" onRefresh={() => { setRefreshing(true); void load(true); }} />}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.brandHeader}>
            <Image resizeMode="contain" source={require("../../assets/harrington-wordmark.png")} style={styles.wordmark} />
            <View style={styles.connectionChip}>
              <View style={[styles.connectionDot, connected && styles.connectionDotLive]} />
              <Text style={[styles.connectionText, connected && styles.connectionTextLive]}>{connected ? "LIVE" : "CONNECTING"}</Text>
            </View>
          </View>

          <View style={styles.titleRow}>
            <View>
              <Text style={styles.kicker}>TEAM COMMUNICATION</Text>
              <Text style={styles.title}>Chats</Text>
              <Text style={styles.subtitle}>Personal and group conversations, live across Harrington.</Text>
            </View>
            {canCreateGroup ? (
              <Pressable accessibilityLabel="Create group chat" onPress={() => setGroupVisible(true)} style={styles.createButton}>
                <Feather color="#07120F" name="users" size={20} />
              </Pressable>
            ) : null}
          </View>

          <View style={styles.searchBox}>
            <Feather color="#7E8D87" name="search" size={18} />
            <TextInput
              accessibilityLabel="Search conversations"
              onChangeText={setQuery}
              placeholder="Search conversations"
              placeholderTextColor="#67756F"
              style={styles.searchInput}
              value={query}
            />
          </View>

          {error ? <View style={styles.error}><Text style={styles.errorText}>{error}</Text></View> : null}

          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Start a conversation</Text>
            <Text style={styles.sectionMeta}>{directory.length} AVAILABLE</Text>
          </View>
          <ScrollView horizontal contentContainerStyle={styles.peopleRow} showsHorizontalScrollIndicator={false} style={styles.peopleScroller}>
            {directory.slice(0, 16).map((person) => {
              return (
                <Pressable key={person.id} onPress={() => void startDirect(person)} style={({ pressed }) => [styles.person, pressed && styles.pressed]}>
                  <View style={styles.personAvatar}>
                    <Text style={styles.personInitials}>{personInitials(person.name)}</Text>
                    {person.photoKey ? <AuthenticatedImage cacheKey={person.photoKey} path={`/api/photos?key=${encodeURIComponent(person.photoKey)}`} style={styles.avatarImage} /> : null}
                    <View style={[styles.presenceDot, onlineUserIds.has(person.id) && styles.presenceDotLive]} />
                  </View>
                  <Text numberOfLines={1} style={styles.personName}>{person.name.split(/\s+/)[0]}</Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Recent conversations</Text>
            <Text style={styles.sectionMeta}>{filteredConversations.length}</Text>
          </View>

          {loading ? <ActivityIndicator color="#D8B26A" style={styles.loader} /> : filteredConversations.length ? filteredConversations.map((conversation) => {
            const peer = conversation.type === "DIRECT" ? conversation.members?.find((member) => member.id !== account?.id) : null;
            const name = conversation.name || peer?.name || "Direct conversation";
            return (
              <Pressable key={conversation.id} onPress={() => openConversation(conversation)} style={({ pressed }) => [styles.conversationRow, pressed && styles.pressed]}>
                <View style={styles.conversationAvatar}>
                  {conversation.type === "GROUP" ? <Feather color="#D8B26A" name="users" size={21} /> : <Text style={styles.conversationInitials}>{personInitials(name)}</Text>}
                  {peer?.photoKey ? <AuthenticatedImage cacheKey={peer.photoKey} path={`/api/photos?key=${encodeURIComponent(peer.photoKey)}`} style={styles.avatarImage} /> : null}
                  {peer ? <View style={[styles.presenceDot, onlineUserIds.has(peer.id) && styles.presenceDotLive]} /> : null}
                </View>
                <View style={styles.conversationCopy}>
                  <View style={styles.conversationTopline}>
                    <Text numberOfLines={1} style={styles.conversationName}>{name}</Text>
                    <Text style={styles.conversationTime}>{timeLabel(conversation.lastMessage?.createdAt || conversation.lastMessageAt)}</Text>
                  </View>
                  <View style={styles.conversationTopline}>
                    <Text numberOfLines={1} style={styles.conversationPreview}>{conversation.lastMessage?.text || (conversation.type === "GROUP" ? `${conversation.members?.length || 0} members` : "Start the conversation")}</Text>
                    {conversation.unread > 0 ? <View style={styles.unread}><Text style={styles.unreadText}>{Math.min(99, conversation.unread)}</Text></View> : null}
                  </View>
                </View>
              </Pressable>
            );
          }) : <View style={styles.empty}><Feather color="#D8B26A" name="message-circle" size={26} /><Text style={styles.emptyTitle}>No conversations yet</Text><Text style={styles.emptyBody}>Choose a colleague above to begin a personal chat.</Text></View>}
        </ScrollView>
        <FieldBottomNav current="Chat" />
      </View>

      <Modal animationType="slide" onRequestClose={() => setGroupVisible(false)} transparent visible={groupVisible}>
        <View style={styles.modalBackdrop}>
          <SafeAreaView style={styles.modalSheet}>
            <View style={styles.modalHead}>
              <View><Text style={styles.modalKicker}>NEW CONVERSATION</Text><Text style={styles.modalTitle}>Create group</Text></View>
              <Pressable accessibilityLabel="Close create group" onPress={() => setGroupVisible(false)} style={styles.closeButton}><Feather color="#F4F1E9" name="x" size={22} /></Pressable>
            </View>
            <TextInput maxLength={120} onChangeText={setGroupName} placeholder="Group name" placeholderTextColor="#68756F" style={styles.groupInput} value={groupName} />
            <Text style={styles.memberLabel}>SELECT MEMBERS · {groupMemberIds.length}</Text>
            <ScrollView contentContainerStyle={styles.memberList}>
              {directory.map((person) => {
                const selected = groupMemberIds.includes(person.id);
                return <Pressable key={person.id} onPress={() => toggleGroupMember(person.id)} style={[styles.memberRow, selected && styles.memberRowSelected]}><View style={styles.memberAvatar}><Text style={styles.memberInitials}>{personInitials(person.name)}</Text></View><View style={styles.memberCopy}><Text style={styles.memberName}>{person.name}</Text><Text style={styles.memberRole}>{person.designation || person.role}</Text></View><Feather color={selected ? "#D8B26A" : "#53625C"} name={selected ? "check-circle" : "circle"} size={21} /></Pressable>;
              })}
            </ScrollView>
            <Pressable disabled={groupBusy} onPress={() => void createGroup()} style={[styles.groupSubmit, groupBusy && styles.disabled]}>{groupBusy ? <ActivityIndicator color="#07120F" /> : <><Text style={styles.groupSubmitText}>Create group chat</Text><Feather color="#07120F" name="arrow-right" size={20} /></>}</Pressable>
          </SafeAreaView>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { backgroundColor: "#07120F", flex: 1 },
  shell: { flex: 1 },
  content: { flexGrow: 1, padding: 18, paddingBottom: 30 },
  brandHeader: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", paddingTop: 6 },
  wordmark: { height: 40, tintColor: "#F4F1E9", width: 204 },
  connectionChip: { alignItems: "center", backgroundColor: "#131F1B", borderRadius: 999, flexDirection: "row", gap: 7, paddingHorizontal: 10, paddingVertical: 7 },
  connectionDot: { backgroundColor: "#6A7671", borderRadius: 4, height: 7, width: 7 },
  connectionDotLive: { backgroundColor: "#53A97C" },
  connectionText: { color: "#82908A", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 0.7 },
  connectionTextLive: { color: "#9FD5B9" },
  titleRow: { alignItems: "flex-end", flexDirection: "row", justifyContent: "space-between", marginTop: 28 },
  kicker: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1.6 },
  title: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 30, marginTop: 6 },
  subtitle: { color: "#9CA8A3", fontFamily: fonts.regular, fontSize: 12, lineHeight: 19, marginTop: 4, maxWidth: 285 },
  createButton: { alignItems: "center", backgroundColor: "#D8B26A", borderRadius: 24, height: 48, justifyContent: "center", width: 48 },
  searchBox: { alignItems: "center", backgroundColor: "#101D19", borderColor: "rgba(255,255,255,0.08)", borderRadius: 13, borderWidth: 1, flexDirection: "row", gap: 10, marginTop: 20, paddingHorizontal: 14 },
  searchInput: { color: "#F4F1E9", flex: 1, fontFamily: fonts.medium, fontSize: 13, minHeight: 52 },
  error: { backgroundColor: "#341C1A", borderColor: "rgba(181,70,60,0.45)", borderRadius: 14, borderWidth: 1, marginTop: 14, padding: 13 },
  errorText: { color: "#F2C9C4", fontFamily: fonts.medium, fontSize: 11, lineHeight: 18 },
  sectionHeader: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", marginTop: 26 },
  sectionTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 17 },
  sectionMeta: { color: "#7E8D87", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 0.9 },
  peopleScroller: { flexGrow: 0, height: 92 },
  peopleRow: { gap: 15, paddingTop: 15, paddingRight: 20 },
  person: { alignItems: "center", width: 62 },
  personAvatar: { alignItems: "center", backgroundColor: "#144532", borderColor: "rgba(216,178,106,0.35)", borderRadius: 25, borderWidth: 1, height: 50, justifyContent: "center", width: 50 },
  personInitials: { color: "#F4F1E9", fontFamily: fonts.bold, fontSize: 12 },
  personName: { color: "#AEB8B3", fontFamily: fonts.medium, fontSize: 11, marginTop: 7, maxWidth: 62 },
  avatarImage: { borderRadius: 999, bottom: 0, height: "100%", left: 0, position: "absolute", right: 0, top: 0, width: "100%" },
  presenceDot: { backgroundColor: "#64716C", borderColor: "#07120F", borderRadius: 6, borderWidth: 2, bottom: -2, height: 12, position: "absolute", right: -1, width: 12 },
  presenceDotLive: { backgroundColor: "#53A97C" },
  conversationRow: { alignItems: "center", borderBottomColor: "rgba(255,255,255,0.09)", borderBottomWidth: 1, flexDirection: "row", gap: 13, minHeight: 78, paddingVertical: 13 },
  conversationAvatar: { alignItems: "center", backgroundColor: "#102D24", borderRadius: 26, height: 52, justifyContent: "center", width: 52 },
  conversationInitials: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 13 },
  conversationCopy: { flex: 1, gap: 7 },
  conversationTopline: { alignItems: "center", flexDirection: "row", justifyContent: "space-between" },
  conversationName: { color: "#F4F1E9", flex: 1, fontFamily: fonts.semibold, fontSize: 13, marginRight: 10 },
  conversationTime: { color: "#80908A", fontFamily: fonts.regular, fontSize: 10 },
  conversationPreview: { color: "#919D98", flex: 1, fontFamily: fonts.regular, fontSize: 12, marginRight: 10 },
  unread: { alignItems: "center", backgroundColor: "#D8B26A", borderRadius: 10, justifyContent: "center", minHeight: 20, minWidth: 20, paddingHorizontal: 5 },
  unreadText: { color: "#07120F", fontFamily: fonts.bold, fontSize: 10 },
  loader: { marginTop: 40 },
  empty: { alignItems: "center", gap: 8, paddingVertical: 46 },
  emptyTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 19 },
  emptyBody: { color: "#8B9892", fontFamily: fonts.regular, fontSize: 12, textAlign: "center" },
  pressed: { opacity: 0.65 },
  modalBackdrop: { backgroundColor: "rgba(0,0,0,0.72)", flex: 1, justifyContent: "flex-end" },
  modalSheet: { backgroundColor: "#07120F", borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: "88%", padding: 18 },
  modalHead: { alignItems: "center", flexDirection: "row", justifyContent: "space-between" },
  modalKicker: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1.4 },
  modalTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 24, marginTop: 4 },
  closeButton: { alignItems: "center", backgroundColor: "#15221E", borderRadius: 20, height: 40, justifyContent: "center", width: 40 },
  groupInput: { backgroundColor: "#101D19", borderColor: "rgba(216,178,106,0.25)", borderRadius: 15, borderWidth: 1, color: "#F4F1E9", fontFamily: fonts.medium, fontSize: 14, marginTop: 20, minHeight: 54, paddingHorizontal: 15 },
  memberLabel: { color: "#8D9A94", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1.1, marginTop: 22 },
  memberList: { paddingBottom: 18, paddingTop: 8 },
  memberRow: { alignItems: "center", borderBottomColor: "rgba(255,255,255,0.08)", borderBottomWidth: 1, flexDirection: "row", gap: 12, paddingVertical: 12 },
  memberRowSelected: { backgroundColor: "rgba(14,77,57,0.24)" },
  memberAvatar: { alignItems: "center", backgroundColor: "#14372B", borderRadius: 20, height: 40, justifyContent: "center", width: 40 },
  memberInitials: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 10 },
  memberCopy: { flex: 1 },
  memberName: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 12 },
  memberRole: { color: "#89968F", fontFamily: fonts.regular, fontSize: 11, marginTop: 3 },
  groupSubmit: { alignItems: "center", backgroundColor: "#D8B26A", borderRadius: 16, flexDirection: "row", justifyContent: "space-between", minHeight: 58, paddingHorizontal: 18 },
  groupSubmitText: { color: "#07120F", fontFamily: fonts.extraBold, fontSize: 13 },
  disabled: { opacity: 0.55 },
});
