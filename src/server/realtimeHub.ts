import type { WebSocket } from 'ws';
import type { UserRole } from './types.ts';

export interface OnlineChatClient {
  ws: WebSocket;
  userId?: string;
  handle?: string;
  displayName?: string;
  level?: number;
  role?: UserRole;
}

const clients = new Set<OnlineChatClient>();

export function registerWsClient(client: OnlineChatClient) {
  clients.add(client);
  broadcastOnlinePresence();
}

export function updateWsClientAuth(
  client: OnlineChatClient,
  info: Omit<OnlineChatClient, 'ws'>
) {
  client.userId = info.userId;
  client.handle = info.handle;
  client.displayName = info.displayName;
  client.level = info.level;
  client.role = info.role;
  broadcastOnlinePresence();
}

export function unregisterWsClient(client: OnlineChatClient) {
  clients.delete(client);
  broadcastOnlinePresence();
}

export function getOnlinePresenceSummary() {
  const uniqueUsers = new Map<
    string,
    { userId: string; handle: string; displayName: string; level: number; role: UserRole }
  >();
  for (const c of clients) {
    if (c.userId && c.handle) {
      uniqueUsers.set(c.userId, {
        userId: c.userId,
        handle: c.handle,
        displayName: c.displayName || c.handle,
        level: c.level ?? 1,
        role: c.role ?? 'member',
      });
    }
  }
  const list = Array.from(uniqueUsers.values());
  return {
    onlineCount: uniqueUsers.size,
    onlineUsers: list,
    users: list,
  };
}

export function broadcastWsEvent(
  payload: Record<string, unknown>,
  options: { requireAuth?: boolean } = {}
) {
  const serialized = JSON.stringify(payload);
  for (const client of clients) {
    if (client.ws.readyState !== 1) continue;
    if (options.requireAuth && !client.userId) continue;
    client.ws.send(serialized);
  }
}

export function broadcastOnlinePresence() {
  broadcastWsEvent(
    {
      type: 'chat:presence',
      ...getOnlinePresenceSummary(),
    },
    { requireAuth: true }
  );
}
