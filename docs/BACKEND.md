# Flora backend plan (Cloudflare)

The backend lets Flora users set a custom status, see their friends' statuses live, and later adds other
social features. It runs entirely on Cloudflare: one Worker, one D1 database, and Durable Objects for the
live part. Identity comes from Roblox's OAuth 2.0 ("Sign in with Roblox").

**Rule that never bends:** the server never sees Roblox cookies. Everything that uses the user's Roblox
session still happens in the extension, directly against Roblox. The server only learns a Roblox user ID,
and only because Roblox's OAuth told it.

---

## 1. Pieces

| Piece | What it does | Free plan limit (per day, resets 00:00 UTC) |
| --- | --- | --- |
| **Worker** `flora-api` | HTTP API, OAuth code exchange, issues Flora session tokens | 100,000 requests, 10 ms CPU per request |
| **D1** `flora` | Users, statuses, settings, (later) other social data | 5M rows read, 100k rows written, 5 GB |
| **Durable Objects** `Hub` (SQLite) | WebSocket connections for live status updates, using the hibernation API | 100,000 requests, 13,000 GB-s |

KV is left out on purpose: its free plan allows only 1,000 writes a day, and D1 covers everything KV would
do here.

When the free limits get tight, the Workers Paid plan is **$5/month** and covers 10M Worker requests and
1M Durable Object requests a month before usage charges start.

## 2. Signing in

Roblox OAuth facts this relies on:

- Authorize at `https://apis.roblox.com/oauth/v1/authorize` and exchange the code at
  `https://apis.roblox.com/oauth/v1/token`.
- `https://apis.roblox.com/oauth/v1/userinfo` gives `sub` (user ID), `preferred_username`, `name`, and `picture`.
- PKCE (S256) is supported. Auth codes last 1 minute, access tokens 15 minutes.
- Scopes are `openid profile` only. Flora asks for identity, nothing else.

The flow:

1. The extension makes a PKCE `code_verifier` and `state`, then opens the authorize URL in a small
   popup window. The redirect is `http://localhost/flora-signin`.
2. The user approves on roblox.com. As soon as the popup heads to the localhost address, the extension
   reads `code` and `state` from it and closes the window. Nothing has to run on localhost.
3. The extension sends `POST /auth/roblox {code, codeVerifier, redirectUri}` to the Worker.
4. The Worker exchanges the code using the **client secret**, which only the Worker holds. It calls
   `userinfo`, then throws Roblox's tokens away: Flora only needed to know who you are.
5. The Worker upserts the user in D1 and returns a Flora session token: 32 random bytes, stored hashed,
   valid for 90 days. The extension keeps it in `browser.storage.local`.
6. Every later request sends `Authorization: Bearer <flora token>`. "Sign out" deletes it on both sides.

Fallback: the Worker also serves `https://flora-api.grovuss.workers.dev/auth/callback`, a real HTTPS page
the popup can land on instead, in case Roblox requires HTTPS when the app is published.

## 3. Data (D1)

```sql
CREATE TABLE users (
  id            INTEGER PRIMARY KEY,         -- Roblox user ID (OAuth sub)
  username      TEXT NOT NULL,
  display_name  TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL,
  visibility    TEXT NOT NULL DEFAULT 'friends'   -- 'everyone' | 'friends' | 'nobody'
);

CREATE TABLE sessions (
  token_hash    TEXT PRIMARY KEY,            -- SHA-256 of the token; the token itself is never stored
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL
);

CREATE TABLE statuses (
  user_id       INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  text          TEXT NOT NULL,               -- up to 80 characters, filtered
  emoji         TEXT,
  expires_at    INTEGER,                     -- null = until cleared
  updated_at    INTEGER NOT NULL
);

CREATE TABLE friend_lists (                  -- each user's Roblox friend IDs, sent by their own extension
  user_id       INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  ids           TEXT NOT NULL,               -- JSON array
  updated_at    INTEGER NOT NULL
);
```

**Friends-only visibility.** Roblox's friends list can no longer be read without a cookie (checked
26 Nov 2026: `friends.roblox.com/v1/users/{id}/friends` fails signed out), so the server can't look it up.
Instead each extension uploads its own friend IDs (`PUT /friends`), and two people only count as friends
when **each one's list contains the other**. Lying about your own list can't make you someone's friend,
because their honest list won't include you.

## 4. API

| Method and path | Auth | What it does |
| --- | --- | --- |
| `POST /auth/roblox` | none | Code exchange (above). Returns `{token, user}`. |
| `POST /auth/signout` | yes | Deletes this session. |
| `GET /me` | yes | Your Flora profile and settings. |
| `PATCH /me` | yes | Change visibility and other settings. |
| `PUT /friends` | yes | Body `{ids: [...]}`: your Roblox friend IDs, read in the browser. |
| `DELETE /me` | yes | Deletes your account and all your data. |
| `PUT /status` | yes | Set `{text, emoji, expiresIn}`. Rate-limited to 10 a minute. |
| `DELETE /status` | yes | Clear your status. |
| `POST /statuses` | yes | Body `{ids: [...]}`, up to 200 IDs. Returns the statuses you're allowed to see, so one call covers a whole friends list. |
| `GET /live` | yes | Opens a WebSocket for live updates (below). |
| `GET /privacy`, `GET /terms` | none | Plain pages. Roblox requires them before an app can be published. |

**Abuse controls.** Status text is capped at 80 characters, links and control characters are stripped,
and a basic word filter runs on it. Rate limits per user are counted in the Hub that user belongs to.

## 5. Live updates (Durable Objects)

- There are 16 `Hub` objects. A user's hub is `userId % 16`.
- The extension opens one WebSocket, `GET /live`. The Worker checks the token and forwards the connection to
  the user's hub, which accepts it with the **hibernation API**. Idle sockets then cost nothing in duration.
- The client sends `{subscribe: [friendIds]}`. The hub remembers which socket watches which IDs, in the
  socket's attachment so it survives hibernation.
- When someone sets a status, the Worker writes it to D1, then sends `{userId, status}` to all 16 hubs. Each
  hub pushes it to the sockets watching that user, after checking that user's visibility setting.
- Outgoing messages and pings are free. A status change costs about 17 Durable Object requests, so the free
  plan handles a few thousand status changes a day with room left over.
- If the socket drops, the extension falls back to calling `POST /statuses` every 60 seconds until it
  reconnects.

## 6. Extension side

- The manifest has a `key`, so the Chrome extension ID is always `depickoblehkpifokkeeolpgflgjemdc`. The OAuth redirect URI
  depends on that ID. The private key stays out of git.
- Host permissions for the Worker's URL and `http://localhost/*` (so Flora can see the sign-in redirect).
- New `utils/flora.ts`: sign in and out, `setStatus`, `getStatuses(ids)`, and a `live()` socket with reconnect.
  The connection is held by the background service worker and shared with the pages.
- UI work:
  - "Sign in with Roblox to use Flora social features" in Settings.
  - A status editor on your profile.
  - Statuses under names in the friends list and on profiles.
  - Visibility setting.
  - "Delete my Flora data" button.

## 7. Repo layout

```
server/
  wrangler.jsonc      Worker config: D1 binding, Hub DO binding, vars
  src/index.ts        routes
  src/auth.ts         OAuth exchange, sessions
  src/hub.ts          Durable Object
  src/filter.ts       status text rules
  migrations/0001_init.sql
```

Deploy with `npx wrangler deploy` from `server/`. Run it locally with `npx wrangler dev`, which uses a local
D1 copy.

## 8. Build order

1. Worker, D1 schema and sign-in. End-to-end test: sign in from the extension and see `GET /me` work.
2. Statuses over plain HTTP (`PUT /status`, `POST /statuses`), shown in the friends list.
3. Live updates via `Hub`.
4. Privacy and terms pages, then submit the Roblox app for review so more than 10 people can sign in.
5. Further social features, which become new tables and routes on the same pieces.

## 9. Limits to know

- Roblox OAuth is labelled **beta** by Roblox and may change.
- While the Roblox app is **private**, only **10 unique users** can authorize it. Publishing it needs:
  - privacy and terms URLs
  - a demo video of 1 minute or less, starting signed out
  - Roblox's review

  After it's published, it can't go back to private.
- Authorizing users need a 13+ Roblox account.
- The app's developer must be **ID-verified** on Roblox.
