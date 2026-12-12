-- Bhai - The Agentic Study Orchestrator
-- Phase 9: Persistent Per-Student Chat History

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(student_id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL DEFAULT '',
  tool_activities JSONB,
  handoffs JSONB,
  action_cards JSONB,
  trace JSONB,
  error TEXT,
  seq BIGSERIAL NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_student_seq
  ON chat_messages(student_id, seq ASC);

ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;
