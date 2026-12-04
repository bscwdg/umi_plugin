-- packages/ai-digest/migrations/002-runs.sql —— 每次生成的运行历史
-- 宿主迁移白名单只允许 CREATE TABLE/INDEX、ALTER TABLE ADD COLUMN；幂等可重入。
-- 旧的 ai_digest 仍保留“每天一行”的幂等主表；这里存每次运行（含手动/定时/重试）。
CREATE TABLE IF NOT EXISTS ai_digest_runs (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  trigger TEXT NOT NULL,
  markdown TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  item_count INTEGER NOT NULL,
  status TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_digest_runs_created ON ai_digest_runs(created_at DESC);
