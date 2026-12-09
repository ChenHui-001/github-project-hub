-- Cloudflare D1 数据库结构
CREATE TABLE IF NOT EXISTS favorites (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  features TEXT NOT NULL DEFAULT '[]',
  scenarios TEXT NOT NULL DEFAULT '[]',
  highlights TEXT NOT NULL DEFAULT '[]',
  collection TEXT NOT NULL DEFAULT '默认收藏夹',
  starred INTEGER NOT NULL DEFAULT 0,
  star_error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_favorites_created ON favorites(created_at DESC);
