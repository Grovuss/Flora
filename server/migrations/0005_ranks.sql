-- Flora ranks and moderation.
-- Ranks: owner, admin, moderator, developer, beta, bughunter, member. The owner
-- is fixed by user ID in code (a stored 'owner' is ignored); this just records it.
ALTER TABLE users ADD COLUMN rank TEXT NOT NULL DEFAULT 'member';
UPDATE users SET rank = 'owner' WHERE id = 11937812;
-- When they last posted, for the posting limit. Kept here so deleting the post doesn't reset it.
ALTER TABLE users ADD COLUMN last_post_at INTEGER NOT NULL DEFAULT 0;

-- Bans from posting. Kept apart from users (no foreign key) on purpose: deleting
-- your Flora account and signing in again must not lift a ban.
CREATE TABLE posting_bans (
  user_id       INTEGER PRIMARY KEY,
  until         INTEGER NOT NULL,                    -- Unix ms; far future for permanent
  by_user_id    INTEGER NOT NULL,
  by_rank       TEXT NOT NULL,                       -- their rank then: lower staff can't undo it
  created_at    INTEGER NOT NULL
);

-- Every staff action, for looking back on. Nothing in the API deletes from it.
CREATE TABLE mod_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id      INTEGER NOT NULL,
  target_id     INTEGER NOT NULL,
  action        TEXT NOT NULL,                       -- rank | ban | unban | delete_post | delete_all_posts
  detail        TEXT,
  created_at    INTEGER NOT NULL
);
CREATE INDEX mod_log_target ON mod_log(target_id, id);
