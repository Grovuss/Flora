-- The Social feed. Posts are public to everyone signed in to Flora.
-- A reply has reply_to set; a repost is a row with repost_of set and no text.

CREATE TABLE posts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text          TEXT NOT NULL DEFAULT '',
  reply_to      INTEGER,                             -- the post this answers, if any
  repost_of     INTEGER,                             -- the post this reposts, if any
  like_count    INTEGER NOT NULL DEFAULT 0,
  reply_count   INTEGER NOT NULL DEFAULT 0,
  repost_count  INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL
);
-- Feeds read newest first by id, so every lookup below walks an index, never the whole table.
CREATE INDEX posts_timeline ON posts(reply_to, id);
CREATE INDEX posts_user ON posts(user_id, id);
CREATE UNIQUE INDEX posts_one_repost ON posts(user_id, repost_of) WHERE repost_of IS NOT NULL;
CREATE INDEX posts_reposts ON posts(repost_of) WHERE repost_of IS NOT NULL;

CREATE TABLE likes (
  post_id       INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (post_id, user_id)
);
CREATE INDEX likes_user ON likes(user_id, post_id);
