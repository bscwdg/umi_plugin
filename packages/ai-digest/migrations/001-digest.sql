-- packages/ai-digest/migrations/001-digest.sql —— 每日简报落库表
-- 宿主迁移白名单只允许 CREATE TABLE/INDEX、ALTER TABLE ADD COLUMN；幂等可重入。
CREATE TABLE IF NOT EXISTS ai_digest (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  trigger TEXT NOT NULL,
  markdown TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  item_count INTEGER NOT NULL,
  status TEXT NOT NULL
);
