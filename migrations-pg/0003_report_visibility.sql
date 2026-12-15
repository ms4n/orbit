-- Cross-team visibility signals (needs_info, target ETA) and lightweight
-- 512-dim OpenAI embeddings for hybrid semantic duplicate matching.

ALTER TABLE reports ADD COLUMN needs_info integer NOT NULL DEFAULT 0;
ALTER TABLE reports ADD COLUMN target text;
ALTER TABLE reports ADD COLUMN embedding jsonb;
ALTER TABLE reports ADD COLUMN embedding_model text;
