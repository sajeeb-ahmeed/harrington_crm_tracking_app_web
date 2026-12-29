export type ChatPerson = {
  id: string;
  name: string;
  employeeId: string;
  role: string;
  photoKey?: string | null;
  designation?: string;
  department?: string;
  lastActiveAt?: string | null;
};

export type ChatAttachment = {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  /** Set while the file is still only on this phone. */
  localUri?: string;
};

export type ChatConversation = {
  id: string;
  type: "DIRECT" | "GROUP";
  name: string;
  memberIds?: string[];
  adminIds?: string[];
  members: ChatPerson[];
  unread: number;
  lastMessageAt?: string | null;
  lastMessage?: {
    id?: string;
    text: string;
    createdAt: string;
    senderId?: string;
    kind?: "TEXT" | "CALL";
    attachmentIds?: string[];
    call?: { status: "COMPLETED" | "MISSED" | "DECLINED" | "CANCELLED" } | null;
  } | null;
};

export type ChatMessage = {
  id: string;
  conversationId: string;
  senderId: string;
  kind?: "TEXT" | "CALL";
  text: string;
  createdAt: string;
  replyToMessageId?: string | null;
  forwardedFromMessageId?: string | null;
  clientMutationId?: string | null;
  location?: { latitude: number; longitude: number; accuracy: number } | null;
  locationShared?: boolean;
  call?: {
    callId: string;
    status: "COMPLETED" | "MISSED" | "DECLINED" | "CANCELLED";
    endReason?: string;
    durationSeconds: number;
    participantIds: string[];
    answeredParticipantIds: string[];
    startedAt?: string | null;
    endedAt: string;
  } | null;
  sender?: ChatPerson | null;
  attachments?: ChatAttachment[];
  /** One emoji per person, by user id. */
  reactions?: Record<string, string>;
  delivery?: {
    state: "PENDING" | "DELIVERED" | "READ" | "FAILED";
    deliveredAt?: string | null;
    readByCount: number;
    recipientCount: number;
  };
};

export type ChatPagination = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};
