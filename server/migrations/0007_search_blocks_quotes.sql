-- Social: quote posts, muting and blocking, and post search.

-- A quote is a post with its own text that shows another post inside it.
ALTER TABLE posts ADD COLUMN quote_of INTEGER;
ALTER TABLE posts ADD COLUMN quote_count INTEGER NOT NULL DEFAULT 0;
CREATE INDEX posts_quotes ON posts(quote_of, id) WHERE quote_of IS NOT NULL;

-- mute: you stop seeing them. block: that, and neither of you can reply to, quote,
-- like, repost or notify the other. Rows about a target outlive the target's account.
CREATE TABLE user_blocks (
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_id     INTEGER NOT NULL,
  kind          TEXT NOT NULL,                       -- mute | block
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (user_id, target_id)
);
CREATE INDEX user_blocks_target ON user_blocks(target_id, kind);

-- Full-text search over post text (not reposts, which have none). Kept in step by triggers;
-- posts are never edited, so inserts and deletes are all there is.
CREATE VIRTUAL TABLE posts_fts USING fts5(
  text,
  content = 'posts',
  content_rowid = 'id',
  tokenize = 'unicode61 remove_diacritics 2'
);
INSERT INTO posts_fts (rowid, text) SELECT id, text FROM posts WHERE repost_of IS NULL;
CREATE TRIGGER posts_fts_insert AFTER INSERT ON posts WHEN new.repost_of IS NULL BEGIN
  INSERT INTO posts_fts (rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER posts_fts_delete AFTER DELETE ON posts WHEN old.repost_of IS NULL BEGIN
  INSERT INTO posts_fts (posts_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;
