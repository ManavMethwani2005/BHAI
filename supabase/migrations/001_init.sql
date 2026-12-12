-- Bhai - The Agentic Study Orchestrator
-- Initial PostgreSQL Schema for Supabase (ap-south-1)
-- Preserves all Zod-validated student personas, subjects, scores, plans, and artifacts.

CREATE TABLE IF NOT EXISTS app_metadata (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS students (
  student_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  semester INTEGER NOT NULL CHECK (semester BETWEEN 1 AND 8),
  branch TEXT NOT NULL,
  university TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('At-risk student', 'Exam-week student', 'On-track student')),
  atkt_subjects TEXT[] NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS student_subjects (
  id BIGSERIAL PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(student_id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  subject_code TEXT NOT NULL,
  is_atkt BOOLEAN NOT NULL DEFAULT FALSE,
  reading_hours DOUBLE PRECISION NOT NULL CHECK (reading_hours >= 0),
  daily_target_hours DOUBLE PRECISION NOT NULL CHECK (daily_target_hours > 0),
  study_streak_days INTEGER NOT NULL CHECK (study_streak_days >= 0),
  overall_performance DOUBLE PRECISION NOT NULL CHECK (overall_performance BETWEEN 0 AND 100),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (student_id, subject_id)
);

CREATE TABLE IF NOT EXISTS subject_modules (
  id BIGSERIAL PRIMARY KEY,
  student_subject_id BIGINT NOT NULL REFERENCES student_subjects(id) ON DELETE CASCADE,
  module_number INTEGER NOT NULL CHECK (module_number > 0),
  module_name TEXT NOT NULL,
  UNIQUE (student_subject_id, module_number)
);

CREATE TABLE IF NOT EXISTS study_progress (
  id BIGSERIAL PRIMARY KEY,
  student_subject_id BIGINT NOT NULL REFERENCES student_subjects(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('bhNotes', 'pyqs', 'vivaImps', 'qbanks')),
  total INTEGER NOT NULL CHECK (total >= 0),
  completed INTEGER NOT NULL CHECK (completed >= 0 AND completed <= total),
  remaining INTEGER NOT NULL GENERATED ALWAYS AS (total - completed) STORED,
  completion_percentage INTEGER NOT NULL CHECK (completion_percentage BETWEEN 0 AND 100),
  note TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (student_subject_id, category)
);

CREATE TABLE IF NOT EXISTS module_scores (
  id BIGSERIAL PRIMARY KEY,
  student_subject_id BIGINT NOT NULL REFERENCES student_subjects(id) ON DELETE CASCADE,
  module_number INTEGER NOT NULL CHECK (module_number > 0),
  module_name TEXT NOT NULL,
  score_type TEXT NOT NULL CHECK (score_type IN ('quiz', 'lab')),
  score DOUBLE PRECISION NOT NULL CHECK (score >= 0),
  max_score DOUBLE PRECISION NOT NULL CHECK (max_score > 0 AND score <= max_score),
  UNIQUE (student_subject_id, module_number, score_type)
);

CREATE TABLE IF NOT EXISTS study_tasks (
  task_id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(student_id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  module_name TEXT NOT NULL,
  title TEXT NOT NULL,
  scheduled_date TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'overdue')),
  priority TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS exams (
  exam_id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(student_id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  exam_date TEXT NOT NULL,
  days_remaining INTEGER NOT NULL CHECK (days_remaining >= 0),
  is_atkt_exam BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS study_slots (
  slot_id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(student_id) ON DELETE CASCADE,
  slot_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  label TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_artifacts (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(student_id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  agent TEXT NOT NULL CHECK (agent IN ('pluto', 'kabir', 'lilic')),
  artifact_type TEXT NOT NULL CHECK (artifact_type IN ('note', 'qbank', 'pyq_pack', 'viva_imp', 'formula_list', 'doubt')),
  title TEXT NOT NULL,
  module_name TEXT,
  summary TEXT,
  item_count INTEGER CHECK (item_count IS NULL OR item_count > 0),
  resolved BOOLEAN,
  saved_at TEXT NOT NULL,
  artifact_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes & Duplicate Prevention
CREATE INDEX IF NOT EXISTS idx_student_subjects_student ON student_subjects(student_id);
CREATE INDEX IF NOT EXISTS idx_subject_modules_ss ON subject_modules(student_subject_id);
CREATE INDEX IF NOT EXISTS idx_study_progress_ss ON study_progress(student_subject_id);
CREATE INDEX IF NOT EXISTS idx_module_scores_ss ON module_scores(student_subject_id);
CREATE INDEX IF NOT EXISTS idx_study_tasks_student_status ON study_tasks(student_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_study_tasks_unique_pending
  ON study_tasks(student_id, subject_id, module_name, title, scheduled_date)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_exams_student ON exams(student_id);
CREATE INDEX IF NOT EXISTS idx_study_slots_student ON study_slots(student_id);
CREATE INDEX IF NOT EXISTS idx_agent_artifacts_student_agent ON agent_artifacts(student_id, agent, subject_id);

-- Row Level Security (Strict: no unrestricted public/anon policies)
ALTER TABLE app_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE students ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE subject_modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE module_scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_artifacts ENABLE ROW LEVEL SECURITY;
