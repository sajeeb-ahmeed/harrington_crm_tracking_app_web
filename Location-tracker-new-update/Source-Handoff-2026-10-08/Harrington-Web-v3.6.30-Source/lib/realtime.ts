import type { Server as SocketIOServer } from "socket.io";

type GlobalRealtime = typeof globalThis & { __harringtonIo?: SocketIOServer };

export function setRealtimeServer(io: SocketIOServer): void {
  (globalThis as GlobalRealtime).__harringtonIo = io;
}

export function realtimeServer(): SocketIOServer | undefined {
  return (globalThis as GlobalRealtime).__harringtonIo;
}

export function emitRealtime(event: string, payload: unknown, rooms: string[]): void {
  const io = realtimeServer();
  if (!io || rooms.length === 0) return;
  const uniqueRooms = [...new Set(rooms.filter(Boolean))];
  if (uniqueRooms.length) io.to(uniqueRooms).emit(event, payload);
}
