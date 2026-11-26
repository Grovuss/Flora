-- Flora's first schema. Times are Unix milliseconds.

CREATE TABLE users (
  id            INTEGER PRIMARY KEY,                 -- Roblox user ID (OAuth "sub")
  username      TEXT NOT NULL,
  display_name  TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL,
  visibility    TEXT NOT NULL DEFAULT 'friends'      -- 'everyone' | 'friends' | 'nobody'
);

CREATE TABLE sessions (
  token_hash    TEXT PRIMARY KEY,                    -- SHA-256 of the token; the token itself is never stored
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE statuses (
  user_id       INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  text          TEXT NOT NULL,
  emoji         TEXT,
  expires_at    INTEGER,                             -- null = until cleared
  updated_at    INTEGER NOT NULL
);

-- Each user's Roblox friend IDs, as their own extension reported them. Two people
-- only count as friends when each one's list has the other, so nobody can make
-- themselves someone's friend by lying about their own list.
CREATE TABLE friend_lists (
  user_id       INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  ids           TEXT NOT NULL,                       -- JSON array of user IDs
  updated_at    INTEGER NOT NULL
);
