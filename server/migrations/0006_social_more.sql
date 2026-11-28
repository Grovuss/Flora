-- Social: hashtags, notifications, rules, reports, blocked words and attachments.

-- The version of the rules each person agreed to (0: none yet). Posting needs the current one.
ALTER TABLE users ADD COLUMN rules_version INTEGER NOT NULL DEFAULT 0;
CREATE INDEX users_username ON users(username COLLATE NOCASE);

-- hidden: enough people reported it, so it's covered until staff look.
-- cleared: staff looked and it's fine, so reports can't cover it again.
ALTER TABLE posts ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
ALTER TABLE posts ADD COLUMN cleared INTEGER NOT NULL DEFAULT 0;
-- Roblox things on a post (JSON list of {kind, id}): decals, games, badges, items, communities, outfits.
ALTER TABLE posts ADD COLUMN attachments TEXT;

CREATE TABLE post_tags (
  tag           TEXT NOT NULL,                       -- lowercase, without the #
  post_id       INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id       INTEGER NOT NULL,
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (tag, post_id)
);
CREATE INDEX post_tags_recent ON post_tags(created_at);
CREATE INDEX post_tags_post ON post_tags(post_id);

-- Hashtags staff took out of Trending.
CREATE TABLE hidden_tags (
  tag           TEXT PRIMARY KEY,
  by_user_id    INTEGER NOT NULL,
  created_at    INTEGER NOT NULL
);

CREATE TABLE notifications (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,                       -- mention | reply
  actor_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id       INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  seen          INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL
);
CREATE INDEX notifications_user ON notifications(user_id, id);
CREATE INDEX notifications_unseen ON notifications(user_id) WHERE seen = 0;
CREATE INDEX notifications_post ON notifications(post_id);

-- Reports outlive the post (no foreign keys), with the text as it was when reported.
CREATE TABLE reports (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id       INTEGER NOT NULL,
  author_id     INTEGER NOT NULL,
  reporter_id   INTEGER NOT NULL,
  reason        TEXT NOT NULL,
  note          TEXT,
  post_text     TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'open',        -- open | dismissed | removed
  created_at    INTEGER NOT NULL,
  UNIQUE (post_id, reporter_id)
);
CREATE INDEX reports_open ON reports(status, post_id);
CREATE INDEX reports_reporter ON reports(reporter_id, created_at);

-- Words posts can't contain. Edited by the owner and admins from the staff page.
CREATE TABLE blocked_words (
  word          TEXT PRIMARY KEY,
  by_user_id    INTEGER NOT NULL,
  created_at    INTEGER NOT NULL
);
