import type { Socket } from "socket.io-client";
import { create } from "zustand";

/**
 * Who is online. The server tells it once per connection, and the app keeps one
 * connection for calls and chat, so a screen that opens later reads it here.
 */
export const useOnlineUsers = create<{ ids: ReadonlySet<string> }>(() => ({ ids: new Set() }));

export function watchPresence(socket: Socket) {
  socket.on("presence:snapshot", (payload: { userIds?: string[] }) => useOnlineUsers.setState({ ids: new Set((payload.userIds || []).map(String)) }));
  socket.on("presence:update", (payload: { userId?: string; online?: boolean }) => {
    if (!payload.userId) return;
    const ids = new Set(useOnlineUsers.getState().ids);
    if (payload.online) ids.add(String(payload.userId)); else ids.delete(String(payload.userId));
    useOnlineUsers.setState({ ids });
  });
}
