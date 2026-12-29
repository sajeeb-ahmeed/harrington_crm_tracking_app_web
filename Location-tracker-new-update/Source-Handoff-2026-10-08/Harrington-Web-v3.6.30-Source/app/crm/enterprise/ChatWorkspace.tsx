"use client";

import { MapPinned, MessageSquareText, Paperclip, Plus, Reply, Search, Send, UsersRound } from "lucide-react";
import Image from "next/image";
import type { FormEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { displayName, initials, stableRecordKey } from "@/lib/display";
import type { EnterprisePagination as Pagination, ModuleProps } from "./contracts";
import { dateTime, DetailDrawer, has, PageShell, Pager, StatePanel, StatusBadge, useDeferredLoad } from "./shared";

type ChatAttachment = { id: string; filename: string; mimeType: string; sizeBytes: number };

function ChatAttachmentView({ attachment }: { attachment: ChatAttachment }) {
  const href = `/api/chat-attachments?id=${encodeURIComponent(attachment.id)}`;
  if (attachment.mimeType.startsWith("image/")) {
    return <a className="chat-media-link" href={href} target="_blank" rel="noreferrer"><Image alt={attachment.filename} className="chat-message-image" height={300} src={href} unoptimized width={360} /></a>;
  }
  if (attachment.mimeType.startsWith("video/")) {
    return <div className="chat-message-media"><video aria-label={`Video attachment ${attachment.filename}`} controls playsInline preload="metadata" src={href} /><small><Paperclip size={13} />{attachment.filename}</small></div>;
  }
  if (attachment.mimeType.startsWith("audio/")) {
    return <div className="chat-message-media chat-message-audio"><audio aria-label="Voice message" controls preload="metadata" src={href} /><small>Voice message</small></div>;
  }
  return <a href={href} target="_blank" rel="noreferrer"><Paperclip size={15} />{attachment.filename} · {Math.max(1, Math.round(attachment.sizeBytes / 1024))} KB</a>;
}

export function ChatWorkspace({ actor, api, notify }: ModuleProps) {
  type Person = { id: string; name: string; employeeId: string; role: string; designation?: string; lastActiveAt?: string | null };
  type Attachment = ChatAttachment;
  type Conversation = { id: string; type: string; name: string; memberIds?: string[]; adminIds?: string[]; members: Person[]; unread: number; lastMessage?: { text: string; createdAt: string } | null };
  type Message = {
    id: string;
    conversationId?: string;
    senderId: string;
    text: string;
    createdAt: string;
    replyToMessageId?: string | null;
    location?: { latitude: number; longitude: number; accuracy: number } | null;
    locationShared?: boolean;
    sender?: Person | null;
    attachments?: Attachment[];
    reactions?: Record<string, string>;
  };

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationPagination, setConversationPagination] = useState<Pagination>({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [directory, setDirectory] = useState<Person[]>([]);
  const [selected, setSelected] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [messagePagination, setMessagePagination] = useState<Pagination>({ page: 1, limit: 40, total: 0, totalPages: 1 });
  const [text, setText] = useState("");
  const [attachLocation, setAttachLocation] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const [conversationSearch, setConversationSearch] = useState("");
  const [messageSearch, setMessageSearch] = useState("");
  const [groupForm, setGroupForm] = useState(false);
  const [groupManage, setGroupManage] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [typingNames, setTypingNames] = useState<string[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());
  const [showAllConversations, setShowAllConversations] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const directoryRef = useRef<Person[]>([]);
  const conversationPageRef = useRef(1);
  const typingTimer = useRef<number | null>(null);

  const load = useCallback(async (page = 1) => {
    const [conversationResult, directoryResult] = await Promise.all([
      api(`/api/chat?page=${page}&limit=20${actor.role === "SUPER_ADMIN" && showAllConversations ? "&includeAll=true" : ""}`),
      api("/api/chat?mode=directory"),
    ]);
    if (!conversationResult.response.ok) return notify("error", String(conversationResult.data.error || "Could not load conversations."));
    setConversations((conversationResult.data.conversations as Conversation[]) || []);
    conversationPageRef.current = page;
    setConversationPagination((conversationResult.data.pagination as Pagination) || { page, limit: 20, total: 0, totalPages: 1 });
    if (directoryResult.response.ok) {
      const nextDirectory = (directoryResult.data.users as Person[]) || [];
      directoryRef.current = nextDirectory;
      setDirectory(nextDirectory);
    }
  }, [actor.role, api, notify, showAllConversations]);

  const loadMessages = useCallback(async (conversation: Conversation, page = 1, appendOlder = false, search = "") => {
    const params = new URLSearchParams({ mode: "messages", conversationId: conversation.id, page: String(page), limit: "40" });
    if (search.trim()) params.set("search", search.trim());
    const { response, data } = await api(`/api/chat?${params}`);
    if (!response.ok) return notify("error", String(data.error || "Could not load messages."));
    const next = (data.messages as Message[]) || [];
    setMessages((current) => appendOlder ? [...next, ...current] : next);
    const members = (data.members as Person[]) || conversation.members || [];
    const serverConversation = (data.conversation as Conversation | undefined) || conversation;
    setSelected((current) => current?.id === conversation.id ? { ...current, ...serverConversation, members } : current);
    setMessagePagination((data.pagination as Pagination) || { page, limit: 40, total: next.length, totalPages: 1 });
  }, [api, notify]);

  useDeferredLoad(load);

  useEffect(() => {
    const socket = io({ path: "/socket.io", transports: ["websocket", "polling"] });
    socketRef.current = socket;
    socket.on("message:new", (message: Message) => {
      if (selectedIdRef.current && message.conversationId === selectedIdRef.current) {
        setMessages((current) => current.some((item) => item.id === message.id) ? current : [...current, message]);
        setMessagePagination((current) => ({ ...current, total: current.total + 1 }));
      }
      void load(conversationPageRef.current);
    });
    socket.on("message:location", (payload: { conversationId?: string; messageId?: string; location?: Message["location"] }) => {
      if (!payload.messageId || !payload.location || payload.conversationId !== selectedIdRef.current) return;
      setMessages((current) => current.map((message) => message.id === payload.messageId
        ? { ...message, location: payload.location, locationShared: true }
        : message));
    });
    socket.on("message:reaction", (payload: { conversationId?: string; messageId?: string; reactions?: Record<string, string> }) => {
      if (payload.conversationId !== selectedIdRef.current) return;
      setMessages((current) => current.map((message) => message.id === payload.messageId ? { ...message, reactions: payload.reactions } : message));
    });
    socket.on("conversation:updated", () => void load(conversationPageRef.current));
    socket.on("typing:start", (payload: { conversationId?: string; userId?: string }) => {
      if (payload.conversationId !== selectedIdRef.current || !payload.userId) return;
      const person = directoryRef.current.find((item) => item.id === payload.userId);
      setTypingNames((current) => [...new Set([...current, person?.name || "A colleague"])]);
    });
    socket.on("typing:stop", (payload: { conversationId?: string; userId?: string }) => {
      if (payload.conversationId !== selectedIdRef.current || !payload.userId) return;
      const person = directoryRef.current.find((item) => item.id === payload.userId);
      setTypingNames((current) => current.filter((name) => name !== (person?.name || "A colleague")));
    });
    socket.on("presence:snapshot", (payload: { userIds?: string[] }) => setOnlineUserIds(new Set((payload.userIds || []).map(String))));
    socket.on("presence:update", (payload: { userId?: string; online?: boolean }) => {
      if (!payload.userId) return;
      setOnlineUserIds((current) => {
        const next = new Set(current);
        if (payload.online) next.add(String(payload.userId)); else next.delete(String(payload.userId));
        return next;
      });
    });
    return () => {
      if (typingTimer.current) window.clearTimeout(typingTimer.current);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [load]);

  const open = async (conversation: Conversation) => {
    if (selectedIdRef.current) socketRef.current?.emit("conversation:leave", selectedIdRef.current);
    selectedIdRef.current = conversation.id;
    setSelected(conversation);
    setMessages([]);
    setTypingNames([]);
    setReplyingTo(null);
    setMessageSearch("");
    setGroupManage(false);
    socketRef.current?.emit("conversation:join", conversation.id);
    await loadMessages(conversation);
  };

  const direct = async (person: Person) => {
    const { response, data } = await api("/api/chat", { method: "POST", body: JSON.stringify({ action: "CREATE_DIRECT", targetUserId: person.id }) });
    if (!response.ok) return notify("error", String(data.error || "Could not open direct chat."));
    await load();
    const conversation = data.conversation as Conversation;
    await open({ ...conversation, members: [person], unread: 0 });
  };

  const createGroup = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const payload = { action: "CREATE_GROUP", name: data.get("name"), memberIds: data.getAll("memberIds").map(String) };
    const result = await api("/api/chat", { method: "POST", body: JSON.stringify(payload) });
    if (!result.response.ok) return notify("error", String(result.data.error || "Could not create group."));
    notify("success", "Group conversation created.");
    setGroupForm(false);
    await load();
    const conversation = result.data.conversation as Conversation;
    await open({ ...conversation, members: directory.filter((person) => (payload.memberIds as string[]).includes(person.id)), unread: 0 });
  };

  const updateGroupMember = async (action: "ADD_MEMBER" | "REMOVE_MEMBER", userId: string) => {
    if (!selected) return;
    const { response, data } = await api("/api/chat", { method: "PATCH", body: JSON.stringify({ action, conversationId: selected.id, userId }) });
    if (!response.ok) return notify("error", String(data.error || "Could not update group membership."));
    const conversation = data.conversation as Conversation;
    const members = directory.filter((person) => conversation.memberIds?.includes(person.id));
    if (conversation.memberIds?.includes(actor.id) && !members.some((person) => person.id === actor.id)) members.unshift({ id: actor.id, name: actor.name, employeeId: "", role: actor.role });
    setSelected((current) => current ? { ...current, ...conversation, members } : current);
    setConversations((current) => current.map((item) => item.id === conversation.id ? { ...item, ...conversation, members } : item));
    notify("success", action === "ADD_MEMBER" ? "Group member added." : "Group member removed.");
  };

  const uploadAttachment = async (file: File) => {
    setUploading(true);
    const form = new FormData();
    form.set("file", file);
    const { response, data } = await api("/api/chat-attachments", { method: "POST", body: form });
    setUploading(false);
    if (!response.ok) return notify("error", String(data.error || "Could not upload attachment."));
    setAttachments((current) => [...current, data.attachment as Attachment].slice(0, 10));
  };

  const sendPayload = async (location?: GeolocationPosition) => {
    if (!selected) return;
    const payload = {
      action: "SEND_MESSAGE",
      conversationId: selected.id,
      text,
      attachmentIds: attachments.map((item) => item.id),
      replyToMessageId: replyingTo?.id || null,
      location: location ? {
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
        accuracy: location.coords.accuracy,
        capturedAt: new Date(location.timestamp).toISOString(),
      } : null,
    };
    const { response, data } = await api("/api/chat", { method: "POST", body: JSON.stringify(payload) });
    if (!response.ok) return notify("error", String(data.error || "Could not send message."));
    const confirmed = data.message as Message | undefined;
    if (confirmed?.id && confirmed.conversationId === selected.id) {
      setMessages((current) => current.some((item) => item.id === confirmed.id) ? current : [...current, confirmed]);
    }
    setText("");
    setAttachments([]);
    setReplyingTo(null);
    setAttachLocation(false);
    socketRef.current?.emit("typing:stop", { conversationId: selected.id });
  };

  const send = () => {
    if (attachLocation) {
      if (!navigator.geolocation) return notify("error", "This browser does not provide geolocation.");
      navigator.geolocation.getCurrentPosition(
        (position) => void sendPayload(position),
        () => notify("error", "Location permission is required for this message snapshot."),
        { enableHighAccuracy: true, timeout: 15_000 },
      );
    } else void sendPayload();
  };

  const onTextChange = (next: string) => {
    setText(next);
    if (!selected) return;
    socketRef.current?.emit("typing:start", { conversationId: selected.id });
    if (typingTimer.current) window.clearTimeout(typingTimer.current);
    typingTimer.current = window.setTimeout(() => socketRef.current?.emit("typing:stop", { conversationId: selected.id }), 1_200);
  };

  const visibleConversations = conversations.filter((conversation) => {
    const name = conversation.name || conversation.members?.filter((member) => member.id !== actor.id).map((member) => member.name).join(", ") || "Direct chat";
    return name.toLowerCase().includes(conversationSearch.toLowerCase());
  });
  const directPeer = selected?.type === "DIRECT" ? selected.members?.find((member) => member.id !== actor.id) : null;
  const canManageSelectedGroup = Boolean(selected?.type === "GROUP" && has(actor, "chat.group.manage") && selected.adminIds?.includes(actor.id));
  const availableGroupMembers = selected ? directory.filter((person) => !selected.memberIds?.includes(person.id)) : [];

  return <PageShell
    title="Team communication"
    description="Authorized direct and group chat with attachments, replies, and optional message-time GPS snapshots."
    icon={<MessageSquareText size={22} />}
    actions={<>
      {actor.role === "SUPER_ADMIN" && <button className="secondary-button" aria-pressed={showAllConversations} onClick={() => { setSelected(null); selectedIdRef.current = null; setShowAllConversations((current) => !current); }}>{showAllConversations ? "My conversations" : "Authorized oversight"}</button>}
      {has(actor, "chat.group.create") && <button className="primary-button" onClick={() => setGroupForm(true)}><Plus size={16} />New group</button>}
    </>}
  >
    <div className="chat-layout">
      <aside className="enterprise-panel conversation-list">
        <div className="panel-title-row"><div><h3>Conversations</h3><p>Real-time operational communication.</p></div></div>
        <label className="chat-search"><Search aria-hidden="true" size={16} /><input value={conversationSearch} onChange={(event) => setConversationSearch(event.target.value)} placeholder="Search current conversations" aria-label="Search conversations" /></label>
        {visibleConversations.map((conversation) => {
          const peer = conversation.type === "DIRECT" ? conversation.members?.find((member) => member.id !== actor.id) : null;
          return <button key={conversation.id} className={`conversation-row ${selected?.id === conversation.id ? "active" : ""}`} onClick={() => void open(conversation)}><span className="conversation-avatar">{conversation.type === "GROUP" ? <UsersRound size={18} /> : peer?.name?.[0] || "D"}{peer && <i className={`presence-dot ${onlineUserIds.has(peer.id) ? "online" : "offline"}`} aria-label={onlineUserIds.has(peer.id) ? "Online" : "Offline"} />}</span><span><strong>{conversation.name || conversation.members?.filter((member) => member.id !== actor.id).map((member) => member.name).join(", ") || "Direct chat"}</strong><small>{peer ? `${onlineUserIds.has(peer.id) ? "Online" : "Offline"} · ` : ""}{conversation.lastMessage?.text || "No messages yet"}</small></span>{conversation.unread > 0 && <i>{conversation.unread}</i>}</button>;
        })}
        {!visibleConversations.length && <StatePanel title="No matching conversations" detail="Try a different search or start a direct chat." />}
        <Pager pagination={conversationPagination} onPage={(page) => void load(page)} />
        <div className="directory"><p className="eyebrow">Start direct chat</p>{directory.slice(0, 12).map((person, index) => { const name = displayName(person.name, person.employeeId); return <button key={stableRecordKey("chat-directory", person.id, person.employeeId, index)} onClick={() => void direct(person)}><span className="directory-avatar">{initials(name)}<i className={`presence-dot ${onlineUserIds.has(person.id) ? "online" : "offline"}`} /></span><span><strong>{name}</strong><small>{onlineUserIds.has(person.id) ? "Online" : person.designation || person.role}</small></span></button>; })}</div>
      </aside>

      <section className="enterprise-panel message-panel">
        {selected ? <>
          <div className="message-head"><div><h3>{selected.name || directPeer?.name || "Direct conversation"}</h3><p>{selected.type === "DIRECT" && directPeer ? `${onlineUserIds.has(directPeer.id) ? "Online now" : `Last active ${dateTime(directPeer.lastActiveAt)}`}` : `${selected.members?.length || 0} authorized member(s)`}</p></div><div className="message-head-actions">{canManageSelectedGroup && <button className="secondary-button small" onClick={() => setGroupManage(true)}>Manage group</button>}<StatusBadge value={selected.type === "DIRECT" && directPeer && !onlineUserIds.has(directPeer.id) ? "OFFLINE" : "LIVE"} /></div></div>
          <form className="message-search" onSubmit={(event) => { event.preventDefault(); void loadMessages(selected, 1, false, messageSearch); }}><label className="message-search-field"><Search aria-hidden="true" size={15} /><input value={messageSearch} onChange={(event) => setMessageSearch(event.target.value)} placeholder="Search messages" aria-label="Search messages in this conversation" /></label><button className="secondary-button small" type="submit">Search</button>{messageSearch && <button className="table-action" type="button" onClick={() => { setMessageSearch(""); void loadMessages(selected); }}>Clear</button>}</form>
          {messagePagination.page < messagePagination.totalPages && <button className="load-older" onClick={() => void loadMessages(selected, messagePagination.page + 1, true, messageSearch)}>Load older messages</button>}
          <div className="message-stream">
            {messages.map((message) => {
              const parent = message.replyToMessageId ? messages.find((item) => item.id === message.replyToMessageId) : null;
              return <div key={message.id} className={`message-bubble ${message.senderId === actor.id ? "mine" : ""}`}>
                <strong>{message.sender?.name || (message.senderId === actor.id ? "You" : "Employee")}</strong>
                {parent && <blockquote>{parent.sender?.name || "Employee"}: {parent.text || "Attachment or location"}</blockquote>}
                {message.text && <p>{message.text}</p>}
                {message.attachments?.map((attachment) => <ChatAttachmentView attachment={attachment} key={attachment.id} />)}
                {message.location && <a href={`https://www.openstreetmap.org/?mlat=${message.location.latitude}&mlon=${message.location.longitude}#map=17/${message.location.latitude}/${message.location.longitude}`} target="_blank" rel="noreferrer"><MapPinned size={15} />View captured location · ±{Math.round(message.location.accuracy)}m</a>}
                {Object.keys(message.reactions || {}).length > 0 && <span className="message-reactions" aria-label="Reactions">{[...new Set(Object.values(message.reactions || {}))].join(" ")}{Object.keys(message.reactions || {}).length > 1 ? ` ${Object.keys(message.reactions || {}).length}` : ""}</span>}
                <footer><small>{dateTime(message.createdAt)}</small><button aria-label="Reply to message" onClick={() => setReplyingTo(message)}><Reply size={14} />Reply</button></footer>
              </div>;
            })}
          </div>
          {typingNames.length > 0 && <p className="typing-indicator">{typingNames.join(", ")} {typingNames.length === 1 ? "is" : "are"} typing…</p>}
          {replyingTo && <div className="reply-preview"><span><strong>Replying to {replyingTo.sender?.name || "message"}</strong><small>{replyingTo.text || "Attachment or location"}</small></span><button aria-label="Cancel reply" onClick={() => setReplyingTo(null)}>×</button></div>}
          {attachments.length > 0 && <div className="attachment-preview">{attachments.map((attachment) => <span key={attachment.id}><Paperclip size={14} />{attachment.filename}<button aria-label={`Remove ${attachment.filename}`} onClick={() => setAttachments((current) => current.filter((item) => item.id !== attachment.id))}>×</button></span>)}</div>}
          <div className="message-composer">
            <textarea aria-label="Message" value={text} onChange={(event) => onTextChange(event.target.value)} placeholder="Write an operational update…" rows={2} />
            <div className="composer-options">
              <label className="location-toggle"><input type="checkbox" checked={attachLocation} onChange={(event) => setAttachLocation(event.target.checked)} /><MapPinned size={16} />Attach current GPS snapshot</label>
              <label className="attachment-button"><input type="file" accept="image/jpeg,image/png,image/webp,video/mp4,application/pdf,audio/mp4" disabled={uploading || attachments.length >= 10} onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadAttachment(file); event.currentTarget.value = ""; }} /><Paperclip size={16} />{uploading ? "Uploading…" : "Attach media"}</label>
            </div>
            <button className="primary-button" disabled={!text.trim() && !attachLocation && attachments.length === 0} onClick={send}><Send size={16} />Send</button>
          </div>
        </> : <StatePanel title="Select a conversation" detail="Choose a group or authorized colleague to begin." />}
      </section>
    </div>

    {groupForm && <DetailDrawer title="Create group conversation" subtitle="Only authorized employees within your scope can be added." onClose={() => setGroupForm(false)}>
      <form className="enterprise-form" onSubmit={createGroup}>
        <label>Group name<input name="name" required maxLength={120} /></label>
        <fieldset className="member-picker"><legend>Members</legend>{directory.map((person) => <label key={person.id}><input type="checkbox" name="memberIds" value={person.id} /><span><strong>{person.name}</strong><small>{person.employeeId} · {person.designation || person.role}</small></span></label>)}</fieldset>
        <button className="primary-button" type="submit">Create group</button>
      </form>
    </DetailDrawer>}
    {groupManage && selected && <DetailDrawer title={`Manage ${selected.name || "group"}`} subtitle="Only group administrators can change membership." onClose={() => setGroupManage(false)}><div className="group-management"><section><h4>Current members</h4>{selected.members?.map((person, index) => { const name = displayName(person.name, person.employeeId); return <div className="group-member-row" key={stableRecordKey("group-member", person.id, person.employeeId, index)}><span className="directory-avatar">{initials(name)}<i className={`presence-dot ${onlineUserIds.has(person.id) ? "online" : "offline"}`} /></span><span><strong>{name}</strong><small>{person.employeeId || person.role}{selected.adminIds?.includes(person.id) ? " · Group admin" : ""}</small></span>{person.id !== actor.id && <button className="danger-button small" onClick={() => void updateGroupMember("REMOVE_MEMBER", person.id)}>Remove</button>}</div>; })}</section><section><h4>Add authorized employee</h4>{availableGroupMembers.length ? availableGroupMembers.map((person, index) => { const name = displayName(person.name, person.employeeId); return <div className="group-member-row" key={stableRecordKey("available-group-member", person.id, person.employeeId, index)}><span className="directory-avatar">{initials(name)}</span><span><strong>{name}</strong><small>{person.employeeId} · {person.designation || person.role}</small></span><button className="secondary-button small" onClick={() => void updateGroupMember("ADD_MEMBER", person.id)}>Add</button></div>; }) : <StatePanel title="Everyone is already included" detail="There are no additional authorized employees to add." />}</section></div></DetailDrawer>}
  </PageShell>;
}
