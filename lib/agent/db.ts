import { promises as fs } from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { z } from "zod";
import {
  ChatMessageRecordSchema,
  KabirArtifactSchema,
  LilicDoubtArtifactSchema,
  PlutoNoteArtifactSchema,
  StudentDatabaseSchema,
  StudyPlanTaskSchema,
} from "./schemas";
import type {
  ChatMessageRecord,
  ExamSchedule,
  KabirArtifact,
  LilicDoubtArtifact,
  PlutoNoteArtifact,
  Student,
  StudentDatabase,
  StudyPlanTask,
  StudySlot,
  Subject,
} from "./types";
import { AppError } from "@/lib/utils/errors";

// ---------------------------------------------------------------------------
// Minimal Pg Interfaces (enables clean testing without real DB connections)
// ---------------------------------------------------------------------------

export interface PgQueryResult<TRow = Record<string, unknown>> {
  rows: TRow[];
  rowCount: number | null;
}

export interface PgClientLike {
  query: <TRow = Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ) => Promise<PgQueryResult<TRow>>;
  release: () => void;
}

export interface PgPoolLike {
  query: <TRow = Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ) => Promise<PgQueryResult<TRow>>;
  connect: () => Promise<PgClientLike>;
}

const DATA_DIR = path.join(process.cwd(), "data");
const SEED_PATH = path.join(DATA_DIR, "seed.json");
const STATE_PATH = path.join(DATA_DIR, "state.json");
const CHAT_HISTORY_PATH = path.join(DATA_DIR, "chat-history.json");

const globalForPg = globalThis as typeof globalThis & {
  __bhaiPgPool?: Pool;
};

let testPoolOverride: PgPoolLike | null = null;

export function setPgPoolForTesting(pool: PgPoolLike | null): void {
  testPoolOverride = pool;
}

function shouldUsePostgres(): boolean {
  if (testPoolOverride) return true;
  if (process.env.BHAI_USE_JSON_DB === "true") return false;
  return Boolean(process.env.DATABASE_URL?.trim());
}

function getPgPool(): PgPoolLike {
  if (testPoolOverride) {
    return testPoolOverride;
  }

  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new AppError("DATABASE_URL is not configured on the server.", {
      statusCode: 500,
      code: "MISSING_DATABASE_URL",
    });
  }

  if (!globalForPg.__bhaiPgPool) {
    const isLocalhost =
      connectionString.includes("localhost") ||
      connectionString.includes("127.0.0.1");

    globalForPg.__bhaiPgPool = new Pool({
      connectionString,
      max: 5,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
      ...(isLocalhost ? {} : { ssl: { rejectUnauthorized: false } }),
    });
  }

  return globalForPg.__bhaiPgPool;
}

function wrapDbError(error: unknown, fallbackMessage: string): AppError {
  if (error instanceof AppError) return error;

  const pgErr = error as { code?: string };
  if (pgErr?.code === "23505") {
    return new AppError("Duplicate record violates uniqueness constraint.", {
      statusCode: 409,
      code: "DUPLICATE_RECORD",
    });
  }

  // Never expose raw connection strings or credentials in error messages
  return new AppError(fallbackMessage, {
    statusCode: 500,
    code: "DATABASE_ERROR",
  });
}

async function withTransaction<T>(
  pool: PgPoolLike,
  fn: (client: PgClientLike) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw wrapDbError(error, "Database transaction failed.");
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// JSON File Helpers (Seed Loading + Local/Test Fallback)
// ---------------------------------------------------------------------------

export async function readSeedFile(): Promise<StudentDatabase> {
  return readAndValidateJsonFile(SEED_PATH, "seed.json");
}

async function readAndValidateJsonFile(
  filePath: string,
  label: string
): Promise<StudentDatabase> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf-8");
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err?.code === "ENOENT") {
      throw new AppError(`${label} file not found at ${filePath}.`, {
        statusCode: 500,
        code: "DATA_FILE_MISSING",
        cause: error,
      });
    }
    throw new AppError(`Failed to read ${label} file.`, {
      statusCode: 500,
      code: "DATA_READ_ERROR",
      cause: error,
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new AppError(`${label} contains invalid JSON.`, {
      statusCode: 500,
      code: "DATA_INVALID_JSON",
      cause: error,
    });
  }

  const result = StudentDatabaseSchema.safeParse(parsed);
  if (!result.success) {
    throw new AppError(`${label} failed schema validation.`, {
      statusCode: 500,
      code: "DATA_VALIDATION_ERROR",
      details: result.error.flatten(),
    });
  }

  return result.data;
}

async function writeStateFileAtomically(data: StudentDatabase): Promise<void> {
  const validatedBefore = StudentDatabaseSchema.safeParse(data);
  if (!validatedBefore.success) {
    throw new AppError("Cannot persist invalid database state.", {
      statusCode: 400,
      code: "DATA_VALIDATION_ERROR",
      details: validatedBefore.error.flatten(),
    });
  }

  await fs.mkdir(DATA_DIR, { recursive: true });
  const tempPath = `${STATE_PATH}.${process.pid}.${Date.now()}.tmp`;
  const serialized = `${JSON.stringify(validatedBefore.data, null, 2)}\n`;

  try {
    await fs.writeFile(tempPath, serialized, "utf-8");
    await fs.rename(tempPath, STATE_PATH);
  } catch (error) {
    await fs.unlink(tempPath).catch(() => undefined);
    throw new AppError("Failed to write state.json safely.", {
      statusCode: 500,
      code: "DATA_WRITE_ERROR",
      cause: error,
    });
  }

  await readAndValidateJsonFile(STATE_PATH, "state.json");
}

async function ensureStateInitialized(): Promise<void> {
  try {
    await fs.access(STATE_PATH);
  } catch {
    const seedData = await readSeedFile();
    await writeStateFileAtomically(seedData);
  }
}

// ---------------------------------------------------------------------------
// PostgreSQL Relational Read & Write Helpers
// ---------------------------------------------------------------------------

interface StudentRow {
  student_id: string;
  name: string;
  semester: number;
  branch: string;
  university: string;
  status: Student["status"];
  atkt_subjects: string[];
}

interface StudentSubjectRow {
  id: number;
  student_id: string;
  subject_id: string;
  subject_name: string;
  subject_code: string;
  is_atkt: boolean;
  reading_hours: number;
  daily_target_hours: number;
  study_streak_days: number;
  overall_performance: number;
}

interface ModuleRow {
  student_subject_id: number;
  module_number: number;
  module_name: string;
}

interface ProgressRow {
  student_subject_id: number;
  category: "bhNotes" | "pyqs" | "vivaImps" | "qbanks";
  total: number;
  completed: number;
  remaining: number;
  completion_percentage: number;
  note: string | null;
}

interface ScoreRow {
  student_subject_id: number;
  module_number: number;
  module_name: string;
  score_type: "quiz" | "lab";
  score: number;
  max_score: number;
}

interface TaskRow {
  task_id: string;
  student_id: string;
  subject_id: string;
  subject_name: string;
  module_name: string;
  title: string;
  scheduled_date: string;
  duration_minutes: number;
  status: StudyPlanTask["status"];
  priority: StudyPlanTask["priority"];
}

interface ExamRow {
  exam_id: string;
  student_id: string;
  subject_id: string;
  subject_name: string;
  exam_date: string;
  days_remaining: number;
  is_atkt_exam: boolean;
}

interface SlotRow {
  slot_id: string;
  student_id: string;
  slot_date: string;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  label: string;
}

interface ArtifactRow {
  id: string;
  student_id: string;
  subject_id: string;
  agent: "pluto" | "kabir" | "lilic";
  artifact_data: unknown;
}

async function fetchStudentsFromPg(
  pool: PgPoolLike,
  filterStudentId?: string
): Promise<{ version: string; generatedAt: string; students: Student[] }> {
  try {
    const metaRes = await pool.query<{ version: string; generated_at: string }>(
      "SELECT version, generated_at FROM app_metadata WHERE id = 1"
    );
    const meta = metaRes.rows[0] ?? {
      version: "1.0.0",
      generated_at: "2026-12-12",
    };

    const studentRes = filterStudentId
      ? await pool.query<StudentRow>(
          "SELECT student_id, name, semester, branch, university, status, atkt_subjects FROM students WHERE LOWER(student_id) = $1 ORDER BY sort_order ASC",
          [filterStudentId.toLowerCase()]
        )
      : await pool.query<StudentRow>(
          "SELECT student_id, name, semester, branch, university, status, atkt_subjects FROM students ORDER BY sort_order ASC"
        );

    if (studentRes.rows.length === 0) {
      return {
        version: meta.version,
        generatedAt: meta.generated_at,
        students: [],
      };
    }

    const studentIds = studentRes.rows.map((r) => r.student_id);

    const [
      subjectsRes,
      tasksRes,
      examsRes,
      slotsRes,
      artifactsRes,
    ] = await Promise.all([
      pool.query<StudentSubjectRow>(
        "SELECT id, student_id, subject_id, subject_name, subject_code, is_atkt, reading_hours, daily_target_hours, study_streak_days, overall_performance FROM student_subjects WHERE student_id = ANY($1::text[]) ORDER BY sort_order ASC",
        [studentIds]
      ),
      pool.query<TaskRow>(
        "SELECT task_id, student_id, subject_id, subject_name, module_name, title, scheduled_date, duration_minutes, status, priority FROM study_tasks WHERE student_id = ANY($1::text[]) ORDER BY created_at ASC, task_id ASC",
        [studentIds]
      ),
      pool.query<ExamRow>(
        "SELECT exam_id, student_id, subject_id, subject_name, exam_date, days_remaining, is_atkt_exam FROM exams WHERE student_id = ANY($1::text[]) ORDER BY days_remaining ASC",
        [studentIds]
      ),
      pool.query<SlotRow>(
        "SELECT slot_id, student_id, slot_date, start_time, end_time, duration_minutes, label FROM study_slots WHERE student_id = ANY($1::text[]) ORDER BY slot_date ASC, start_time ASC",
        [studentIds]
      ),
      pool.query<ArtifactRow>(
        "SELECT id, student_id, subject_id, agent, artifact_data FROM agent_artifacts WHERE student_id = ANY($1::text[]) ORDER BY created_at ASC, id ASC",
        [studentIds]
      ),
    ]);

    const ssIds = subjectsRes.rows.map((s) => s.id);
    const [modulesRes, progressRes, scoresRes] =
      ssIds.length > 0
        ? await Promise.all([
            pool.query<ModuleRow>(
              "SELECT student_subject_id, module_number, module_name FROM subject_modules WHERE student_subject_id = ANY($1::bigint[]) ORDER BY module_number ASC",
              [ssIds]
            ),
            pool.query<ProgressRow>(
              "SELECT student_subject_id, category, total, completed, remaining, completion_percentage, note FROM study_progress WHERE student_subject_id = ANY($1::bigint[])",
              [ssIds]
            ),
            pool.query<ScoreRow>(
              "SELECT student_subject_id, module_number, module_name, score_type, score, max_score FROM module_scores WHERE student_subject_id = ANY($1::bigint[]) ORDER BY module_number ASC",
              [ssIds]
            ),
          ])
        : [{ rows: [] }, { rows: [] }, { rows: [] }];

    const students: Student[] = studentRes.rows.map((sRow) => {
      const sSubjects = subjectsRes.rows
        .filter((sub) => sub.student_id === sRow.student_id)
        .map((sub): Subject => {
          const mods = modulesRes.rows
            .filter((m) => m.student_subject_id === sub.id)
            .map((m) => ({
              moduleNumber: Number(m.module_number),
              moduleName: m.module_name,
            }));

          const progRows = progressRes.rows.filter(
            (p) => p.student_subject_id === sub.id
          );
          const pickProg = (cat: ProgressRow["category"]) => {
            const p = progRows.find((r) => r.category === cat);
            if (!p) {
              return {
                total: 0,
                completed: 0,
                remaining: 0,
                completionPercentage: 0,
              };
            }
            return {
              total: Number(p.total),
              completed: Number(p.completed),
              remaining: Number(p.remaining),
              completionPercentage: Number(p.completion_percentage),
              ...(p.note ? { note: p.note } : {}),
            };
          };

          const subScores = scoresRes.rows.filter(
            (sc) => sc.student_subject_id === sub.id
          );

          const subArtifacts = artifactsRes.rows.filter(
            (a) =>
              a.student_id === sRow.student_id && a.subject_id === sub.subject_id
          );

          const plutoNotes = subArtifacts
            .filter((a) => a.agent === "pluto")
            .map((a) => PlutoNoteArtifactSchema.parse(a.artifact_data));
          const kabirPacks = subArtifacts
            .filter((a) => a.agent === "kabir")
            .map((a) => KabirArtifactSchema.parse(a.artifact_data));
          const lilicDoubts = subArtifacts
            .filter((a) => a.agent === "lilic")
            .map((a) => LilicDoubtArtifactSchema.parse(a.artifact_data));

          return {
            subjectId: sub.subject_id,
            subjectName: sub.subject_name,
            subjectCode: sub.subject_code,
            isAtkt: Boolean(sub.is_atkt),
            modules: mods,
            materialProgress: {
              bhNotes: pickProg("bhNotes"),
              pyqs: pickProg("pyqs"),
              vivaImps: pickProg("vivaImps"),
              qbanks: pickProg("qbanks"),
            },
            studyStats: {
              readingHours: Number(sub.reading_hours),
              dailyTargetHours: Number(sub.daily_target_hours),
              studyStreakDays: Number(sub.study_streak_days),
            },
            performance: {
              quizScores: subScores
                .filter((sc) => sc.score_type === "quiz")
                .map((sc) => ({
                  moduleNumber: Number(sc.module_number),
                  moduleName: sc.module_name,
                  score: Number(sc.score),
                  maxScore: Number(sc.max_score),
                })),
              labScores: subScores
                .filter((sc) => sc.score_type === "lab")
                .map((sc) => ({
                  moduleNumber: Number(sc.module_number),
                  moduleName: sc.module_name,
                  score: Number(sc.score),
                  maxScore: Number(sc.max_score),
                })),
              overallPerformance: Number(sub.overall_performance),
            },
            savedArtifacts: {
              plutoNotes,
              kabirPacks,
              lilicDoubts,
            },
          };
        });

      const studyPlan: StudyPlanTask[] = tasksRes.rows
        .filter((t) => t.student_id === sRow.student_id)
        .map((t) => ({
          taskId: t.task_id,
          title: t.title,
          subjectId: t.subject_id,
          subjectName: t.subject_name,
          moduleName: t.module_name,
          scheduledDate: t.scheduled_date,
          durationMinutes: Number(t.duration_minutes),
          status: t.status,
          priority: t.priority,
        }));

      const exams: ExamSchedule[] = examsRes.rows
        .filter((e) => e.student_id === sRow.student_id)
        .map((e) => ({
          examId: e.exam_id,
          subjectId: e.subject_id,
          subjectName: e.subject_name,
          examDate: e.exam_date,
          daysRemaining: Number(e.days_remaining),
          isAtktExam: Boolean(e.is_atkt_exam),
        }));

      const availableStudySlots: StudySlot[] = slotsRes.rows
        .filter((sl) => sl.student_id === sRow.student_id)
        .map((sl) => ({
          slotId: sl.slot_id,
          date: sl.slot_date,
          startTime: sl.start_time,
          endTime: sl.end_time,
          durationMinutes: Number(sl.duration_minutes),
          label: sl.label,
        }));

      return {
        studentId: sRow.student_id,
        name: sRow.name,
        semester: Number(sRow.semester),
        branch: sRow.branch,
        university: sRow.university,
        status: sRow.status,
        atktSubjects: Array.isArray(sRow.atkt_subjects) ? sRow.atkt_subjects : [],
        subjects: sSubjects,
        studyPlan,
        exams,
        availableStudySlots,
      };
    });

    return {
      version: meta.version,
      generatedAt: meta.generated_at,
      students,
    };
  } catch (error) {
    throw wrapDbError(error, "Failed to query student records from database.");
  }
}

export async function writeDatabaseToPgClient(
  client: PgClientLike,
  data: StudentDatabase,
  options?: { replaceExisting?: boolean }
): Promise<void> {
  const validated = StudentDatabaseSchema.parse(data);
  const replace = options?.replaceExisting ?? true;

  if (replace) {
    await client.query("DELETE FROM students");
    await client.query("DELETE FROM app_metadata");
  }

  await client.query(
    `INSERT INTO app_metadata (id, version, generated_at)
     VALUES (1, $1, $2)
     ON CONFLICT (id) DO NOTHING`,
    [validated.version, validated.generatedAt]
  );

  for (let sIdx = 0; sIdx < validated.students.length; sIdx++) {
    const student = validated.students[sIdx];
    await client.query(
      `INSERT INTO students (student_id, name, semester, branch, university, status, atkt_subjects, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (student_id) DO NOTHING`,
      [
        student.studentId,
        student.name,
        student.semester,
        student.branch,
        student.university,
        student.status,
        student.atktSubjects,
        sIdx,
      ]
    );

    for (let subIdx = 0; subIdx < student.subjects.length; subIdx++) {
      const sub = student.subjects[subIdx];
      const ssRes = await client.query<{ id: number }>(
        `INSERT INTO student_subjects (
           student_id, subject_id, subject_name, subject_code, is_atkt,
           reading_hours, daily_target_hours, study_streak_days, overall_performance, sort_order
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (student_id, subject_id) DO UPDATE SET student_id = EXCLUDED.student_id
         RETURNING id`,
        [
          student.studentId,
          sub.subjectId,
          sub.subjectName,
          sub.subjectCode,
          sub.isAtkt,
          sub.studyStats.readingHours,
          sub.studyStats.dailyTargetHours,
          sub.studyStats.studyStreakDays,
          sub.performance.overallPerformance,
          subIdx,
        ]
      );
      const studentSubjectId = ssRes.rows[0].id;

      for (const mod of sub.modules) {
        await client.query(
          `INSERT INTO subject_modules (student_subject_id, module_number, module_name)
           VALUES ($1, $2, $3)
           ON CONFLICT (student_subject_id, module_number) DO NOTHING`,
          [studentSubjectId, mod.moduleNumber, mod.moduleName]
        );
      }

      const categories = [
        ["bhNotes", sub.materialProgress.bhNotes],
        ["pyqs", sub.materialProgress.pyqs],
        ["vivaImps", sub.materialProgress.vivaImps],
        ["qbanks", sub.materialProgress.qbanks],
      ] as const;

      for (const [category, prog] of categories) {
        await client.query(
          `INSERT INTO study_progress (student_subject_id, category, total, completed, completion_percentage, note)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (student_subject_id, category) DO NOTHING`,
          [
            studentSubjectId,
            category,
            prog.total,
            prog.completed,
            prog.completionPercentage,
            prog.note ?? null,
          ]
        );
      }

      for (const quiz of sub.performance.quizScores) {
        await client.query(
          `INSERT INTO module_scores (student_subject_id, module_number, module_name, score_type, score, max_score)
           VALUES ($1, $2, $3, 'quiz', $4, $5)
           ON CONFLICT (student_subject_id, module_number, score_type) DO NOTHING`,
          [studentSubjectId, quiz.moduleNumber, quiz.moduleName, quiz.score, quiz.maxScore]
        );
      }

      for (const lab of sub.performance.labScores) {
        await client.query(
          `INSERT INTO module_scores (student_subject_id, module_number, module_name, score_type, score, max_score)
           VALUES ($1, $2, $3, 'lab', $4, $5)
           ON CONFLICT (student_subject_id, module_number, score_type) DO NOTHING`,
          [studentSubjectId, lab.moduleNumber, lab.moduleName, lab.score, lab.maxScore]
        );
      }

      for (const note of sub.savedArtifacts.plutoNotes) {
        await insertArtifactRow(client, student.studentId, "pluto", note);
      }
      for (const pack of sub.savedArtifacts.kabirPacks) {
        await insertArtifactRow(client, student.studentId, "kabir", pack);
      }
      for (const doubt of sub.savedArtifacts.lilicDoubts) {
        await insertArtifactRow(client, student.studentId, "lilic", doubt);
      }
    }

    for (const task of student.studyPlan) {
      await client.query(
        `INSERT INTO study_tasks (task_id, student_id, subject_id, subject_name, module_name, title, scheduled_date, duration_minutes, status, priority)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (task_id) DO NOTHING`,
        [
          task.taskId,
          student.studentId,
          task.subjectId,
          task.subjectName,
          task.moduleName,
          task.title,
          task.scheduledDate,
          task.durationMinutes,
          task.status,
          task.priority,
        ]
      );
    }

    for (const exam of student.exams) {
      await client.query(
        `INSERT INTO exams (exam_id, student_id, subject_id, subject_name, exam_date, days_remaining, is_atkt_exam)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (exam_id) DO NOTHING`,
        [
          exam.examId,
          student.studentId,
          exam.subjectId,
          exam.subjectName,
          exam.examDate,
          exam.daysRemaining,
          exam.isAtktExam,
        ]
      );
    }

    for (const slot of student.availableStudySlots) {
      await client.query(
        `INSERT INTO study_slots (slot_id, student_id, slot_date, start_time, end_time, duration_minutes, label)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (slot_id) DO NOTHING`,
        [
          slot.slotId,
          student.studentId,
          slot.date,
          slot.startTime,
          slot.endTime,
          slot.durationMinutes,
          slot.label,
        ]
      );
    }
  }
}

async function insertArtifactRow(
  client: Pick<PgClientLike, "query">,
  studentId: string,
  agent: "pluto" | "kabir" | "lilic",
  artifact: PlutoNoteArtifact | KabirArtifact | LilicDoubtArtifact
): Promise<void> {
  const artifactType =
    agent === "pluto"
      ? "note"
      : agent === "lilic"
        ? "doubt"
        : (artifact as KabirArtifact).type;

  const summary =
    agent === "pluto" ? ((artifact as PlutoNoteArtifact).summary ?? null) : null;
  const itemCount =
    agent === "kabir" ? ((artifact as KabirArtifact).itemCount ?? null) : null;
  const resolved =
    agent === "lilic" ? (artifact as LilicDoubtArtifact).resolved : null;

  await client.query(
    `INSERT INTO agent_artifacts (
       id, student_id, subject_id, subject_name, agent, artifact_type,
       title, module_name, summary, item_count, resolved, saved_at, artifact_data
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [
      artifact.id,
      studentId,
      artifact.subjectId,
      artifact.subjectName,
      agent,
      artifactType,
      artifact.title,
      artifact.moduleName ?? null,
      summary,
      itemCount,
      resolved,
      artifact.savedAt,
      JSON.stringify(artifact),
    ]
  );
}

// ---------------------------------------------------------------------------
// Public Database API (Preserved Signatures + Granular Operations)
// ---------------------------------------------------------------------------

export async function getDatabase(): Promise<StudentDatabase> {
  if (shouldUsePostgres()) {
    const pool = getPgPool();
    const assembled = await fetchStudentsFromPg(pool);
    return StudentDatabaseSchema.parse(assembled);
  }

  await ensureStateInitialized();
  return readAndValidateJsonFile(STATE_PATH, "state.json");
}

export async function getAllStudents(): Promise<Student[]> {
  const db = await getDatabase();
  return db.students;
}

export async function getStudentById(studentId: string): Promise<Student> {
  const normalizedId = studentId.trim().toLowerCase();
  if (!normalizedId) {
    throw new AppError("Student ID must not be empty.", {
      statusCode: 400,
      code: "INVALID_STUDENT_ID",
    });
  }

  if (shouldUsePostgres()) {
    const pool = getPgPool();
    const res = await fetchStudentsFromPg(pool, normalizedId);
    if (res.students.length === 0) {
      const allRes = await pool.query<{ student_id: string }>(
        "SELECT student_id FROM students ORDER BY sort_order ASC"
      );
      const available = allRes.rows.map((r) => r.student_id).join(", ");
      throw new AppError(
        `Unknown student ID "${studentId}". Available students: ${available}.`,
        {
          statusCode: 404,
          code: "STUDENT_NOT_FOUND",
        }
      );
    }
    return res.students[0];
  }

  const db = await getDatabase();
  const student = db.students.find(
    (item) => item.studentId.toLowerCase() === normalizedId
  );

  if (!student) {
    const available = db.students.map((s) => s.studentId).join(", ");
    throw new AppError(
      `Unknown student ID "${studentId}". Available students: ${available}.`,
      {
        statusCode: 404,
        code: "STUDENT_NOT_FOUND",
      }
    );
  }

  return student;
}

export async function updateDatabase(
  updatedData: StudentDatabase
): Promise<StudentDatabase> {
  if (shouldUsePostgres()) {
    const pool = getPgPool();
    await withTransaction(pool, (client) =>
      writeDatabaseToPgClient(client, updatedData, { replaceExisting: true })
    );
    return getDatabase();
  }

  await ensureStateInitialized();
  await writeStateFileAtomically(updatedData);
  return readAndValidateJsonFile(STATE_PATH, "state.json");
}

export async function resetState(): Promise<StudentDatabase> {
  const seedData = await readSeedFile();

  if (shouldUsePostgres()) {
    const pool = getPgPool();
    await withTransaction(pool, (client) =>
      writeDatabaseToPgClient(client, seedData, { replaceExisting: true })
    );
    return getDatabase();
  }

  await writeStateFileAtomically(seedData);
  return readAndValidateJsonFile(STATE_PATH, "state.json");
}

export async function addStudyTask(
  studentId: string,
  rawTask: StudyPlanTask
): Promise<StudyPlanTask> {
  const task = StudyPlanTaskSchema.parse(rawTask);
  const student = await getStudentById(studentId);

  if (shouldUsePostgres()) {
    const pool = getPgPool();
    try {
      await pool.query(
        `INSERT INTO study_tasks (
           task_id, student_id, subject_id, subject_name, module_name,
           title, scheduled_date, duration_minutes, status, priority
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          task.taskId,
          student.studentId,
          task.subjectId,
          task.subjectName,
          task.moduleName,
          task.title,
          task.scheduledDate,
          task.durationMinutes,
          task.status,
          task.priority,
        ]
      );
      return task;
    } catch (error) {
      throw wrapDbError(error, "Failed to save study task.");
    }
  }

  const db = await getDatabase();
  const nextDb = structuredClone(db);
  const target = nextDb.students.find((s) => s.studentId === student.studentId);
  if (!target) {
    throw new AppError(`Unknown student ID "${studentId}".`, {
      statusCode: 404,
      code: "STUDENT_NOT_FOUND",
    });
  }

  const duplicatePending = target.studyPlan.some(
    (t) =>
      t.status === "pending" &&
      task.status === "pending" &&
      t.subjectId === task.subjectId &&
      t.moduleName === task.moduleName &&
      t.title === task.title &&
      t.scheduledDate === task.scheduledDate
  );
  if (duplicatePending) {
    throw new AppError("Duplicate pending study task already exists.", {
      statusCode: 409,
      code: "DUPLICATE_RECORD",
    });
  }

  target.studyPlan.push(task);
  await updateDatabase(nextDb);
  return task;
}

export async function addAgentArtifact(
  studentId: string,
  agent: "pluto" | "kabir" | "lilic",
  rawArtifact: PlutoNoteArtifact | KabirArtifact | LilicDoubtArtifact
): Promise<PlutoNoteArtifact | KabirArtifact | LilicDoubtArtifact> {
  const artifact =
    agent === "pluto"
      ? PlutoNoteArtifactSchema.parse(rawArtifact)
      : agent === "kabir"
        ? KabirArtifactSchema.parse(rawArtifact)
        : LilicDoubtArtifactSchema.parse(rawArtifact);

  const student = await getStudentById(studentId);

  if (shouldUsePostgres()) {
    const pool = getPgPool();
    try {
      await insertArtifactRow(pool, student.studentId, agent, artifact);
      return artifact;
    } catch (error) {
      throw wrapDbError(error, "Failed to save agent artifact.");
    }
  }

  const db = await getDatabase();
  const nextDb = structuredClone(db);
  const targetStudent = nextDb.students.find(
    (s) => s.studentId === student.studentId
  );
  const targetSubject = targetStudent?.subjects.find(
    (s) => s.subjectId === artifact.subjectId
  );
  if (!targetSubject) {
    throw new AppError("Failed to locate target subject for persistence.", {
      statusCode: 500,
      code: "PERSISTENCE_TARGET_MISSING",
    });
  }

  if (agent === "pluto") {
    targetSubject.savedArtifacts.plutoNotes.push(artifact as PlutoNoteArtifact);
  } else if (agent === "kabir") {
    targetSubject.savedArtifacts.kabirPacks.push(artifact as KabirArtifact);
  } else {
    targetSubject.savedArtifacts.lilicDoubts.push(
      artifact as LilicDoubtArtifact
    );
  }

  await updateDatabase(nextDb);
  return artifact;
}

// ---------------------------------------------------------------------------
// Chat History Persistence (Per-Student)
// ---------------------------------------------------------------------------

const ChatHistoryFileSchema = z.record(
  z.string(),
  z.array(ChatMessageRecordSchema)
);

async function readJsonChatHistoryFile(): Promise<
  Record<string, ChatMessageRecord[]>
> {
  try {
    const raw = await fs.readFile(CHAT_HISTORY_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    return ChatHistoryFileSchema.parse(parsed);
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err?.code === "ENOENT") {
      return {};
    }
    throw new AppError("Failed to read chat history file.", {
      statusCode: 500,
      code: "CHAT_HISTORY_READ_ERROR",
    });
  }
}

async function writeJsonChatHistoryFile(
  data: Record<string, ChatMessageRecord[]>
): Promise<void> {
  const validated = ChatHistoryFileSchema.parse(data);
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tempPath = `${CHAT_HISTORY_PATH}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tempPath, `${JSON.stringify(validated, null, 2)}\n`, "utf-8");
  await fs.rename(tempPath, CHAT_HISTORY_PATH);
}

interface ChatMessageRow {
  id: string;
  student_id: string;
  role: "user" | "assistant";
  content: string;
  tool_activities: unknown;
  handoffs: unknown;
  action_cards: unknown;
  trace: unknown;
  error: string | null;
  created_at: Date | string;
}

export async function getChatHistory(
  studentId: string
): Promise<ChatMessageRecord[]> {
  const student = await getStudentById(studentId);

  if (shouldUsePostgres()) {
    const pool = getPgPool();
    try {
      const res = await pool.query<ChatMessageRow>(
        `SELECT id, student_id, role, content, tool_activities, handoffs, action_cards, trace, error, created_at
         FROM chat_messages
         WHERE student_id = $1
         ORDER BY seq ASC`,
        [student.studentId]
      );

      return res.rows.map((row) =>
        ChatMessageRecordSchema.parse({
          id: row.id,
          studentId: row.student_id,
          role: row.role,
          content: row.content,
          ...(row.tool_activities ? { toolActivities: row.tool_activities } : {}),
          ...(row.handoffs ? { handoffs: row.handoffs } : {}),
          ...(row.action_cards ? { actionCards: row.action_cards } : {}),
          ...(row.trace ? { trace: row.trace } : {}),
          ...(row.error ? { error: row.error } : {}),
          ...(row.created_at
            ? {
                createdAt:
                  row.created_at instanceof Date
                    ? row.created_at.toISOString()
                    : String(row.created_at),
              }
            : {}),
        })
      );
    } catch (error) {
      throw wrapDbError(error, "Failed to load chat history.");
    }
  }

  const all = await readJsonChatHistoryFile();
  return all[student.studentId] ?? [];
}

export async function appendChatMessage(
  studentId: string,
  rawMessage: Omit<ChatMessageRecord, "studentId"> & { studentId?: string }
): Promise<ChatMessageRecord> {
  const student = await getStudentById(studentId);
  const record = ChatMessageRecordSchema.parse({
    ...rawMessage,
    studentId: student.studentId,
    createdAt: rawMessage.createdAt ?? new Date().toISOString(),
  });

  if (shouldUsePostgres()) {
    const pool = getPgPool();
    try {
      await pool.query(
        `INSERT INTO chat_messages (
           id, student_id, role, content, tool_activities, handoffs, action_cards, trace, error
         )
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb, $9)
         ON CONFLICT (id) DO NOTHING`,
        [
          record.id,
          student.studentId,
          record.role,
          record.content,
          record.toolActivities ? JSON.stringify(record.toolActivities) : null,
          record.handoffs ? JSON.stringify(record.handoffs) : null,
          record.actionCards ? JSON.stringify(record.actionCards) : null,
          record.trace ? JSON.stringify(record.trace) : null,
          record.error ?? null,
        ]
      );
      return record;
    } catch (error) {
      throw wrapDbError(error, "Failed to save chat message.");
    }
  }

  const all = await readJsonChatHistoryFile();
  const list = all[student.studentId] ?? [];
  if (!list.some((m) => m.id === record.id)) {
    all[student.studentId] = [...list, record];
    await writeJsonChatHistoryFile(all);
  }
  return record;
}

export async function clearChatHistory(studentId: string): Promise<void> {
  const student = await getStudentById(studentId);

  if (shouldUsePostgres()) {
    const pool = getPgPool();
    try {
      await pool.query("DELETE FROM chat_messages WHERE student_id = $1", [
        student.studentId,
      ]);
      return;
    } catch (error) {
      throw wrapDbError(error, "Failed to clear chat history.");
    }
  }

  const all = await readJsonChatHistoryFile();
  delete all[student.studentId];
  await writeJsonChatHistoryFile(all);
}
