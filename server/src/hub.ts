import { DurableObject } from 'cloudflare:workers';
import type { Env, Status, Visibility } from './env';
import { cleanIds, mutualFriends } from './social';

const MAX_WATCH = 2000;

/** What each socket remembers. It's stored on the socket so it survives hibernation. */
interface Attachment {
  userId: number;
  watching: number[];
}

/**
 * Holds live connections for a slice of users (userId % 16). Sockets are
 * accepted with the hibernation API, so idle connections cost nothing.
 *
 * Client → hub: {"type":"subscribe","ids":[...]} (replaces the previous list), "ping".
 * Hub → client: {"type":"subscribed","ids":[...]}, {"type":"status","userId":1,"status":{...}|null},
 *   {"type":"post","id":1,"userId":1,"replyTo":null}, "pong".
 */
export class Hub extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  /** Called by the Worker after it checked the token; `userId` is trusted. */
  async fetch(request: Request) {
    const userId = Number(new URL(request.url).searchParams.get('userId'));
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [`u${userId}`]);
    server.serializeAttachment({ userId, watching: [] } satisfies Attachment);
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { 'Sec-WebSocket-Protocol': 'flora' },
    });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== 'string' || message.length > 64_000) return;
    let msg: { type?: string; ids?: unknown };
    try {
      msg = JSON.parse(message);
    } catch {
      return;
    }
    if (msg.type !== 'subscribe') return;
    const att = ws.deserializeAttachment() as Attachment;
    let ids: number[];
    try {
      ids = cleanIds(msg.ids, MAX_WATCH);
    } catch {
      ws.send(JSON.stringify({ type: 'error', message: `Subscribe to at most ${MAX_WATCH} IDs.` }));
      return;
    }
    // Only real (mutual) friends can be watched live. "Everyone"-visible
    // strangers can still be looked up over HTTP.
    const friends = await mutualFriends(this.env, att.userId, ids);
    const watching = [...friends];
    ws.serializeAttachment({ ...att, watching } satisfies Attachment);
    ws.send(JSON.stringify({ type: 'subscribed', ids: watching }));
  }

  async webSocketClose(ws: WebSocket, code: number) {
    try {
      ws.close(code === 1005 ? 1000 : code, 'bye');
    } catch {
      // Already closed.
    }
  }

  /** Something new for `userId` (a mention or reply): tell their open pages to look. */
  async notify(userId: number) {
    for (const ws of this.ctx.getWebSockets(`u${userId}`)) {
      try {
        ws.send(JSON.stringify({ type: 'notification' }));
      } catch {
        // Gone.
      }
    }
  }

  /** Someone posted: tell every socket, so open feeds can offer to show it. */
  async newPost(post: { id: number; userId: number; replyTo: number | null }) {
    const msg = JSON.stringify({ type: 'post', ...post });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
      } catch {
        // Socket went away between listing and sending.
      }
    }
  }

  /** A user's status changed: push it to every socket here that should see it. */
  async publish(userId: number, status: Status | null, visibility: Visibility) {
    const msg = JSON.stringify({ type: 'status', userId, status: visibility === 'nobody' ? null : status });
    const own = JSON.stringify({ type: 'status', userId, status });
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (!att) continue;
      try {
        if (att.userId === userId) ws.send(own);
        else if (att.watching.includes(userId)) ws.send(msg);
      } catch {
        // Socket went away between listing and sending.
      }
    }
  }
}
