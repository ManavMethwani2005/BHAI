import assert from "node:assert/strict";
import {
  addAgentArtifact,
  addStudyTask,
  appendChatMessage,
  clearChatHistory,
  getAllStudents,
  getChatHistory,
  getDatabase,
  getStudentById,
  type PgClientLike,
  type PgPoolLike,
  type PgQueryResult,
  readSeedFile,
  resetState,
  setPgPoolForTesting,
  writeDatabaseToPgClient,
} from "../lib/agent/db";
import { AppError } from "../lib/utils/errors";

// ---------------------------------------------------------------------------
// In-Memory PostgreSQL Mock Adapter (verifies SQL calls, transactions, JSONB,
// unique constraints, and persona isolation without touching any real DB)
// ---------------------------------------------------------------------------

function createInMemoryPgPool(): {
  pool: PgPoolLike;
  state: {
    txLog: string[];
    failNextInsert: boolean;
  };
} {
  let nextSsId = 1;
  let nextChatSeq = 1;
  let metadata: { version: string; generated_at: string } | null = null;
  let students: Array<Record<string, unknown>> = [];
  let studentSubjects: Array<Record<string, unknown>> = [];
  let subjectModules: Array<Record<string, unknown>> = [];
  let studyProgress: Array<Record<string, unknown>> = [];
  let moduleScores: Array<Record<string, unknown>> = [];
  let studyTasks: Array<Record<string, unknown>> = [];
  let exams: Array<Record<string, unknown>> = [];
  let studySlots: Array<Record<string, unknown>> = [];
  let agentArtifacts: Array<Record<string, unknown>> = [];
  let chatMessages: Array<Record<string, unknown>> = [];

  const state = {
    txLog: [] as string[],
    failNextInsert: false,
  };

  let snapshot: string | null = null;

  const takeSnapshot = () =>
    JSON.stringify({
      nextSsId,
      metadata,
      students,
      studentSubjects,
      subjectModules,
      studyProgress,
      moduleScores,
      studyTasks,
      exams,
      studySlots,
      agentArtifacts,
    });

  const restoreSnapshot = (snap: string) => {
    const parsed = JSON.parse(snap);
    nextSsId = parsed.nextSsId;
    metadata = parsed.metadata;
    students = parsed.students;
    studentSubjects = parsed.studentSubjects;
    subjectModules = parsed.subjectModules;
    studyProgress = parsed.studyProgress;
    moduleScores = parsed.moduleScores;
    studyTasks = parsed.studyTasks;
    exams = parsed.exams;
    studySlots = parsed.studySlots;
    agentArtifacts = parsed.agentArtifacts;
  };

  const runQuery = async <TRow = Record<string, unknown>>(
    rawSql: string,
    values: unknown[] = []
  ): Promise<PgQueryResult<TRow>> => {
    const sql = rawSql.replace(/\s+/g, " ").trim();

    if (sql === "BEGIN") {
      state.txLog.push("BEGIN");
      snapshot = takeSnapshot();
      return { rows: [], rowCount: 0 };
    }
    if (sql === "COMMIT") {
      state.txLog.push("COMMIT");
      snapshot = null;
      return { rows: [], rowCount: 0 };
    }
    if (sql === "ROLLBACK") {
      state.txLog.push("ROLLBACK");
      if (snapshot) {
        restoreSnapshot(snapshot);
        snapshot = null;
      }
      return { rows: [], rowCount: 0 };
    }

    if (sql.startsWith("DELETE FROM students")) {
      students = [];
      studentSubjects = [];
      subjectModules = [];
      studyProgress = [];
      moduleScores = [];
      studyTasks = [];
      exams = [];
      studySlots = [];
      agentArtifacts = [];
      return { rows: [], rowCount: 0 };
    }
    if (sql.startsWith("DELETE FROM app_metadata")) {
      metadata = null;
      return { rows: [], rowCount: 0 };
    }

    if (sql.startsWith("INSERT INTO app_metadata")) {
      if (!metadata) {
        metadata = {
          version: String(values[0]),
          generated_at: String(values[1]),
        };
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith("INSERT INTO students")) {
      if (state.failNextInsert) {
        state.failNextInsert = false;
        throw new Error("Simulated SQL failure inside transaction");
      }
      const studentId = String(values[0]);
      if (!students.some((s) => s.student_id === studentId)) {
        students.push({
          student_id: studentId,
          name: values[1],
          semester: values[2],
          branch: values[3],
          university: values[4],
          status: values[5],
          atkt_subjects: values[6],
          sort_order: values[7],
        });
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith("INSERT INTO student_subjects")) {
      const studentId = String(values[0]);
      const subjectId = String(values[1]);
      let existing = studentSubjects.find(
        (ss) => ss.student_id === studentId && ss.subject_id === subjectId
      );
      if (!existing) {
        existing = {
          id: nextSsId++,
          student_id: studentId,
          subject_id: subjectId,
          subject_name: values[2],
          subject_code: values[3],
          is_atkt: values[4],
          reading_hours: values[5],
          daily_target_hours: values[6],
          study_streak_days: values[7],
          overall_performance: values[8],
          sort_order: values[9],
        };
        studentSubjects.push(existing);
      }
      return { rows: [{ id: existing.id } as unknown as TRow], rowCount: 1 };
    }

    if (sql.startsWith("INSERT INTO subject_modules")) {
      const ssId = Number(values[0]);
      const modNum = Number(values[1]);
      if (
        !subjectModules.some(
          (m) => m.student_subject_id === ssId && m.module_number === modNum
        )
      ) {
        subjectModules.push({
          student_subject_id: ssId,
          module_number: modNum,
          module_name: values[2],
        });
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith("INSERT INTO study_progress")) {
      const ssId = Number(values[0]);
      const cat = String(values[1]);
      if (
        !studyProgress.some(
          (p) => p.student_subject_id === ssId && p.category === cat
        )
      ) {
        const total = Number(values[2]);
        const completed = Number(values[3]);
        studyProgress.push({
          student_subject_id: ssId,
          category: cat,
          total,
          completed,
          remaining: total - completed,
          completion_percentage: Number(values[4]),
          note: values[5],
        });
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith("INSERT INTO module_scores")) {
      const ssId = Number(values[0]);
      const modNum = Number(values[1]);
      const scoreType = sql.includes("'quiz'") ? "quiz" : "lab";
      if (
        !moduleScores.some(
          (sc) =>
            sc.student_subject_id === ssId &&
            sc.module_number === modNum &&
            sc.score_type === scoreType
        )
      ) {
        moduleScores.push({
          student_subject_id: ssId,
          module_number: modNum,
          module_name: values[2],
          score_type: scoreType,
          score: values[3],
          max_score: values[4],
        });
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith("INSERT INTO study_tasks")) {
      const taskId = String(values[0]);
      const studentId = String(values[1]);
      const subjectId = String(values[2]);
      const moduleName = String(values[4]);
      const title = String(values[5]);
      const scheduledDate = String(values[6]);
      const status = String(values[8]);

      if (studyTasks.some((t) => t.task_id === taskId)) {
        if (sql.includes("ON CONFLICT (task_id) DO NOTHING")) {
          return { rows: [], rowCount: 0 };
        }
        const err = new Error("duplicate task_id") as Error & { code: string };
        err.code = "23505";
        throw err;
      }

      if (
        status === "pending" &&
        studyTasks.some(
          (t) =>
            t.status === "pending" &&
            t.student_id === studentId &&
            t.subject_id === subjectId &&
            t.module_name === moduleName &&
            t.title === title &&
            t.scheduled_date === scheduledDate
        )
      ) {
        const err = new Error("duplicate pending task") as Error & {
          code: string;
        };
        err.code = "23505";
        throw err;
      }

      studyTasks.push({
        task_id: taskId,
        student_id: studentId,
        subject_id: subjectId,
        subject_name: values[3],
        module_name: moduleName,
        title,
        scheduled_date: scheduledDate,
        duration_minutes: values[7],
        status,
        priority: values[9],
      });
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith("INSERT INTO exams")) {
      const examId = String(values[0]);
      if (!exams.some((e) => e.exam_id === examId)) {
        exams.push({
          exam_id: examId,
          student_id: values[1],
          subject_id: values[2],
          subject_name: values[3],
          exam_date: values[4],
          days_remaining: values[5],
          is_atkt_exam: values[6],
        });
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith("INSERT INTO study_slots")) {
      const slotId = String(values[0]);
      if (!studySlots.some((sl) => sl.slot_id === slotId)) {
        studySlots.push({
          slot_id: slotId,
          student_id: values[1],
          slot_date: values[2],
          start_time: values[3],
          end_time: values[4],
          duration_minutes: values[5],
          label: values[6],
        });
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith("INSERT INTO agent_artifacts")) {
      const id = String(values[0]);
      if (!agentArtifacts.some((a) => a.id === id)) {
        agentArtifacts.push({
          id,
          student_id: values[1],
          subject_id: values[2],
          subject_name: values[3],
          agent: values[4],
          artifact_type: values[5],
          title: values[6],
          module_name: values[7],
          summary: values[8],
          item_count: values[9],
          resolved: values[10],
          saved_at: values[11],
          artifact_data: JSON.parse(String(values[12])),
        });
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith("INSERT INTO chat_messages")) {
      const id = String(values[0]);
      if (!chatMessages.some((m) => m.id === id)) {
        chatMessages.push({
          id,
          student_id: values[1],
          role: values[2],
          content: values[3],
          tool_activities: values[4] ? JSON.parse(String(values[4])) : null,
          handoffs: values[5] ? JSON.parse(String(values[5])) : null,
          action_cards: values[6] ? JSON.parse(String(values[6])) : null,
          trace: values[7] ? JSON.parse(String(values[7])) : null,
          error: values[8],
          seq: nextChatSeq++,
          created_at: new Date().toISOString(),
        });
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith("DELETE FROM chat_messages")) {
      const studentId = String(values[0]);
      chatMessages = chatMessages.filter((m) => m.student_id !== studentId);
      return { rows: [], rowCount: 1 };
    }

    if (sql.includes("FROM chat_messages")) {
      const studentId = String(values[0]);
      const rows = chatMessages
        .filter((m) => m.student_id === studentId)
        .sort((a, b) => Number(a.seq) - Number(b.seq));
      return { rows: rows as unknown as TRow[], rowCount: rows.length };
    }

    // SELECT queries
    if (sql.includes("FROM app_metadata")) {
      return {
        rows: (metadata ? [metadata] : []) as unknown as TRow[],
        rowCount: metadata ? 1 : 0,
      };
    }

    if (sql.includes("FROM students")) {
      const rows = sql.includes("WHERE LOWER(student_id)")
        ? students.filter(
            (s) => String(s.student_id).toLowerCase() === String(values[0])
          )
        : [...students];
      return { rows: rows as unknown as TRow[], rowCount: rows.length };
    }

    if (sql.includes("FROM student_subjects")) {
      const ids = values[0] as string[];
      const rows = studentSubjects.filter((s) =>
        ids.includes(String(s.student_id))
      );
      return { rows: rows as unknown as TRow[], rowCount: rows.length };
    }

    if (sql.includes("FROM study_tasks")) {
      const ids = values[0] as string[];
      const rows = studyTasks.filter((t) => ids.includes(String(t.student_id)));
      return { rows: rows as unknown as TRow[], rowCount: rows.length };
    }

    if (sql.includes("FROM exams")) {
      const ids = values[0] as string[];
      const rows = exams.filter((e) => ids.includes(String(e.student_id)));
      return { rows: rows as unknown as TRow[], rowCount: rows.length };
    }

    if (sql.includes("FROM study_slots")) {
      const ids = values[0] as string[];
      const rows = studySlots.filter((sl) =>
        ids.includes(String(sl.student_id))
      );
      return { rows: rows as unknown as TRow[], rowCount: rows.length };
    }

    if (sql.includes("FROM agent_artifacts")) {
      const ids = values[0] as string[];
      const rows = agentArtifacts.filter((a) =>
        ids.includes(String(a.student_id))
      );
      return { rows: rows as unknown as TRow[], rowCount: rows.length };
    }

    if (sql.includes("FROM subject_modules")) {
      const ssIds = values[0] as number[];
      const rows = subjectModules.filter((m) =>
        ssIds.includes(Number(m.student_subject_id))
      );
      return { rows: rows as unknown as TRow[], rowCount: rows.length };
    }

    if (sql.includes("FROM study_progress")) {
      const ssIds = values[0] as number[];
      const rows = studyProgress.filter((p) =>
        ssIds.includes(Number(p.student_subject_id))
      );
      return { rows: rows as unknown as TRow[], rowCount: rows.length };
    }

    if (sql.includes("FROM module_scores")) {
      const ssIds = values[0] as number[];
      const rows = moduleScores.filter((sc) =>
        ssIds.includes(Number(sc.student_subject_id))
      );
      return { rows: rows as unknown as TRow[], rowCount: rows.length };
    }

    throw new Error(`Unhandled mock SQL: ${sql}`);
  };

  const client: PgClientLike = {
    query: runQuery,
    release: () => undefined,
  };

  const pool: PgPoolLike = {
    query: runQuery,
    connect: async () => client,
  };

  return { pool, state };
}

async function runPostgresSmokeTests() {
  console.log("Running Phase 8 PostgreSQL adapter smoke tests...\n");

  const { pool, state } = createInMemoryPgPool();
  setPgPoolForTesting(pool);

  try {
    // 1. Transactional reset/seed from seed.json
    const seeded = await resetState();
    assert.equal(seeded.students.length, 3);
    assert.ok(state.txLog.includes("BEGIN") && state.txLog.includes("COMMIT"));
    console.log("[PASS] 1. Transactional seed & resetState() populated all 3 personas");

    // 2. Idempotent seed (writeDatabaseToPgClient with replaceExisting: false)
    const rawSeed = await readSeedFile();
    const client = await pool.connect();
    await writeDatabaseToPgClient(client, rawSeed, { replaceExisting: false });
    client.release();
    const afterIdempotentSeed = await getAllStudents();
    assert.equal(afterIdempotentSeed.length, 3);
    console.log("[PASS] 2. Idempotent seed did not duplicate records");

    // 3. Reads & Rohan exact values
    const rohan = await getStudentById("rohan");
    assert.equal(rohan.subjects[0].materialProgress.bhNotes.completionPercentage, 42);
    assert.equal(rohan.subjects[0].materialProgress.bhNotes.remaining, 18);
    assert.equal(
      rohan.subjects[0].savedArtifacts.plutoNotes[0].title,
      "Banker's Algorithm"
    );
    await assert.rejects(
      () => getStudentById("unknown"),
      (err: unknown) => err instanceof AppError && err.code === "STUDENT_NOT_FOUND"
    );
    console.log("[PASS] 3. Reads & unknown student 404 verified");

    // 4. Granular addStudyTask + duplicate pending task prevention
    const newTask = {
      taskId: "task-pg-1",
      title: "PG Deadlocks Revision",
      subjectId: "os",
      subjectName: "Operating Systems",
      moduleName: "Deadlocks",
      scheduledDate: "2026-12-13",
      durationMinutes: 60,
      status: "pending" as const,
      priority: "high" as const,
    };
    await addStudyTask("rohan", newTask);
    const rohanUpdated = await getStudentById("rohan");
    assert.ok(rohanUpdated.studyPlan.some((t) => t.taskId === "task-pg-1"));

    await assert.rejects(
      () =>
        addStudyTask("rohan", {
          ...newTask,
          taskId: "task-pg-duplicate",
        }),
      (err: unknown) => err instanceof AppError && err.code === "DUPLICATE_RECORD"
    );
    console.log("[PASS] 4. Granular addStudyTask() & duplicate pending task rejection verified");

    // 5. Granular addAgentArtifact + JSONB preservation
    const kabirArtifact = {
      id: "kabir-pg-test-1",
      type: "qbank" as const,
      title: "PG Persisted QBank",
      subjectId: "os",
      subjectName: "Operating Systems",
      moduleName: "Deadlocks",
      itemCount: 12,
      savedAt: "2026-12-12",
    };
    await addAgentArtifact("rohan", "kabir", kabirArtifact);
    const rohanWithArtifact = await getStudentById("rohan");
    const persisted = rohanWithArtifact.subjects[0].savedArtifacts.kabirPacks.find(
      (p) => p.id === "kabir-pg-test-1"
    );
    assert.deepEqual(persisted, kabirArtifact);
    console.log("[PASS] 5. Granular addAgentArtifact() preserved complete artifact JSONB");

    // 6. Persona isolation
    const priya = await getStudentById("priya");
    const arjun = await getStudentById("arjun");
    assert.ok(!priya.studyPlan.some((t) => t.taskId === "task-pg-1"));
    assert.ok(!arjun.studyPlan.some((t) => t.taskId === "task-pg-1"));
    console.log("[PASS] 6. Persona isolation verified (Priya & Arjun unaffected)");

    // 7. Transaction rollback on failure
    state.failNextInsert = true;
    await assert.rejects(() => resetState());
    assert.ok(state.txLog.includes("ROLLBACK"));
    const dbAfterRollback = await getDatabase();
    assert.equal(dbAfterRollback.students.length, 3);
    console.log("[PASS] 7. Transaction rolled back cleanly on mid-transaction failure");

    // 8. Chat history persistence, ordering, duplicate IDs, and persona isolation
    await appendChatMessage("rohan", {
      id: "pg-msg-1",
      role: "user",
      content: "Where am I weak?",
    });
    await appendChatMessage("rohan", {
      id: "pg-msg-2",
      role: "assistant",
      content: "Deadlocks is at 30%.",
      actionCards: [
        {
          type: "START_QUIZ",
          title: "Start Quiz: Operating Systems",
          description: "Practice Deadlocks",
          status: "recommended",
          payload: { subjectId: "os", module: "Deadlocks" },
        },
      ],
      trace: { modelUsed: "openai/gpt-4o-mini", fallbackTriggered: false },
    });
    // Duplicate ID must be ignored (ON CONFLICT DO NOTHING)
    await appendChatMessage("rohan", {
      id: "pg-msg-1",
      role: "user",
      content: "Duplicate attempt",
    });
    await appendChatMessage("priya", {
      id: "pg-msg-priya-1",
      role: "user",
      content: "Priya message",
    });

    const rohanChat = await getChatHistory("rohan");
    assert.equal(rohanChat.length, 2);
    assert.equal(rohanChat[0].id, "pg-msg-1");
    assert.equal(rohanChat[0].content, "Where am I weak?");
    assert.equal(rohanChat[1].id, "pg-msg-2");
    assert.equal(rohanChat[1].actionCards?.length, 1);

    const priyaChat = await getChatHistory("priya");
    assert.equal(priyaChat.length, 1);
    assert.equal(priyaChat[0].id, "pg-msg-priya-1");

    await clearChatHistory("rohan");
    assert.equal((await getChatHistory("rohan")).length, 0);
    assert.equal((await getChatHistory("priya")).length, 1);
    console.log("[PASS] 8. Chat history ordering, duplicate IDs, persona & deletion isolation verified");

    console.log("\nAll 8 Phase 9 PostgreSQL adapter smoke tests passed!");
  } finally {
    setPgPoolForTesting(null);
  }
}

runPostgresSmokeTests().catch((err) => {
  console.error("Phase 8 PostgreSQL smoke test failed:", err);
  process.exit(1);
});
