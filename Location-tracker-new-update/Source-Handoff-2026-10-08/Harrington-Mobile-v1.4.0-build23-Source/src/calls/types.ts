import type { ChatConversation, ChatPerson } from "../chat/types";

export type CallParticipantStatus = "INVITED" | "JOINED" | "DECLINED" | "LEFT" | "MISSED";

export type CallSnapshot = {
  id: string;
  conversationId: string;
  conversationName: string;
  conversationType: "DIRECT" | "GROUP";
  createdBy: string;
  createdAt: string;
  startedAt: string | null;
  participants: Array<{ userId: string; status: CallParticipantStatus; joinedAt: string | null }>;
  profiles: Array<Pick<ChatPerson, "id" | "name" | "employeeId" | "photoKey" | "designation">>;
  maxParticipants: number;
  mediaSecurity: "DTLS-SRTP";
};

export type CallPhase = "idle" | "incoming" | "ringing" | "connecting" | "active" | "ended" | "error";

export type CallContextValue = {
  call: CallSnapshot | null;
  phase: CallPhase;
  muted: boolean;
  speaker: boolean;
  durationSeconds: number;
  error: string;
  startCall: (conversation: ChatConversation) => Promise<void>;
  acceptCall: () => Promise<void>;
  declineCall: () => Promise<void>;
  leaveCall: () => Promise<void>;
  toggleMute: () => void;
  toggleSpeaker: () => void;
};

export type CallConfig = {
  iceServers: Array<{ urls: string[]; username?: string; credential?: string }>;
  relayReady: boolean;
  maxParticipants: number;
  ringTimeoutSeconds: number;
  mediaSecurity: "DTLS-SRTP";
};

export type CallAck = { ok: boolean; error?: string; call?: CallSnapshot | null };

