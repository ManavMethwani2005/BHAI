process.env.BHAI_USE_JSON_DB = "true";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { resetState } from "../lib/agent/db";
import {
  get_agent_artifacts,
  GetAgentArtifactsOutputSchema,
  get_student_progress,
  GetStudentProgressOutputSchema,
  get_study_plan,
  GetStudyPlanOutputSchema,
  get_weak_topics,
  GetWeakTopicsOutputSchema,
  mutate_study_plan_or_recommend_action,
  MutateOrRecommendOutputSchema,
} from "../lib/agent/tools";
import { AppError } from "../lib/utils/errors";

const EXEC_OPTS = {
  toolCallId: "smoke-test-call",
  messages: [],
  context: {},
};

async function runToolSmokeTests() {
  console.log("Running Phase 3 tool smoke tests...\n");

  const seedPath = path.join(process.cwd(), "data", "seed.json");
  const seedBefore = await fs.readFile(seedPath, "utf-8");

  await resetState();

  // 1. Rohan: get_student_progress("rohan", "Operating Systems")
  const rohanProgress = GetStudentProgressOutputSchema.parse(
    await get_student_progress.execute(
      { studentId: "rohan", subject: "Operating Systems" },
      EXEC_OPTS
    )
  );
  assert.equal(rohanProgress.subjects.length, 1);
  assert.equal(
    rohanProgress.subjects[0].materialProgress.bhNotes.completionPercentage,
    42
  );
  assert.equal(rohanProgress.subjects[0].materialProgress.bhNotes.remaining, 18);
  console.log("[PASS] 1. Rohan OS progress: 42% BH Notes, 18 remaining pages");

  // Also test alias matching ("os")
  const rohanProgressAlias = GetStudentProgressOutputSchema.parse(
    await get_student_progress.execute(
      { studentId: "rohan", subject: "os" },
      EXEC_OPTS
    )
  );
  assert.equal(rohanProgressAlias.subjects[0].subjectId, "os");

  // 2. Rohan: get_weak_topics("rohan", "Operating Systems")
  const rohanWeak = GetWeakTopicsOutputSchema.parse(
    await get_weak_topics.execute(
      { studentId: "rohan", subject: "OS" },
      EXEC_OPTS
    )
  );
  assert.equal(rohanWeak.topics[0].moduleName, "Deadlocks");
  assert.equal(rohanWeak.topics[0].quizScore?.percentage, 30);
  const memTopic = rohanWeak.topics.find(
    (t) => t.moduleName === "Memory Management"
  );
  assert.equal(memTopic?.quizScore?.percentage, 45);
  console.log(
    "[PASS] 2. Rohan OS weak topics: Deadlocks 30%, Memory Management 45%"
  );

  // 3. Rohan: get_agent_artifacts("rohan", "Operating Systems")
  const rohanArtifacts = GetAgentArtifactsOutputSchema.parse(
    await get_agent_artifacts.execute(
      { studentId: "rohan", subject: "Operating Systems" },
      EXEC_OPTS
    )
  );
  assert.ok(
    rohanArtifacts.pluto.some((n) => n.title === "Banker's Algorithm")
  );
  assert.ok(
    rohanArtifacts.kabir.qbanks.some((q) => q.moduleName === "Deadlocks")
  );
  console.log(
    "[PASS] 3. Rohan OS artifacts: Banker's Algorithm + Deadlocks QBank"
  );

  // 4. Rohan: get_study_plan("rohan", "3days")
  const rohanPlan = GetStudyPlanOutputSchema.parse(
    await get_study_plan.execute(
      { studentId: "rohan", range: "3days" },
      EXEC_OPTS
    )
  );
  assert.equal(rohanPlan.overdueTasks.length, 1);
  assert.ok(
    rohanPlan.exams.some((e) => e.subjectId === "os" && e.daysRemaining === 4)
  );
  console.log(
    "[PASS] 4. Rohan 3-day study plan: 1 overdue task + upcoming OS exam"
  );

  // 5. Rohan: mutate_study_plan_or_recommend_action SCHEDULE_REVISION
  const scheduled = MutateOrRecommendOutputSchema.parse(
    await mutate_study_plan_or_recommend_action.execute(
      {
        studentId: "rohan",
        action: {
          type: "SCHEDULE_REVISION",
          subject: "OS",
          module: "Deadlocks",
          taskTitle: "3-Day Deadlocks Recovery Sprint",
          scheduledDate: "2026-12-13",
          durationMinutes: 90,
          priority: "high",
        },
      },
      EXEC_OPTS
    )
  );
  assert.equal(scheduled.persisted, true);
  assert.ok(scheduled.createdTask?.taskId);
  assert.ok(
    scheduled.updatedStudyPlan?.some(
      (t) => t.taskId === scheduled.createdTask?.taskId
    )
  );
  const rohanPlanAfter = GetStudyPlanOutputSchema.parse(
    await get_study_plan.execute(
      { studentId: "rohan", range: "3days" },
      EXEC_OPTS
    )
  );
  assert.ok(
    rohanPlanAfter.upcomingTasks.some(
      (t) => t.taskId === scheduled.createdTask?.taskId
    )
  );
  console.log("[PASS] 5. Scheduled 3-day revision task and verified persistence");

  // 6. Priya's weak topics
  const priyaWeak = GetWeakTopicsOutputSchema.parse(
    await get_weak_topics.execute({ studentId: "priya" }, EXEC_OPTS)
  );
  assert.ok(
    priyaWeak.weakTopicsCount >= 3,
    "Priya should have multiple weak topics"
  );
  console.log(
    `[PASS] 6. Verified Priya's weak topics (${priyaWeak.weakTopicsCount} weak modules)`
  );

  // 7. Arjun's saved artifacts
  const arjunArtifacts = GetAgentArtifactsOutputSchema.parse(
    await get_agent_artifacts.execute({ studentId: "arjun" }, EXEC_OPTS)
  );
  assert.ok(arjunArtifacts.pluto.length >= 2);
  assert.ok(arjunArtifacts.kabir.qbanks.length >= 1);
  assert.ok(arjunArtifacts.kabir.pyqPacks.length >= 1);
  assert.ok(arjunArtifacts.lilic.length >= 1);
  console.log(
    `[PASS] 7. Verified Arjun's saved artifacts (total: ${arjunArtifacts.totalCount})`
  );

  // 8. Test all remaining action-card types
  const openPluto = MutateOrRecommendOutputSchema.parse(
    await mutate_study_plan_or_recommend_action.execute(
      {
        studentId: "rohan",
        action: { type: "OPEN_PLUTO_NOTE", noteId: "pluto-rohan-os-1" },
      },
      EXEC_OPTS
    )
  );
  assert.equal(openPluto.actionCard.type, "OPEN_PLUTO_NOTE");

  const openKabir = MutateOrRecommendOutputSchema.parse(
    await mutate_study_plan_or_recommend_action.execute(
      {
        studentId: "rohan",
        action: { type: "OPEN_KABIR_PACK", packId: "kabir-rohan-os-1" },
      },
      EXEC_OPTS
    )
  );
  assert.equal(openKabir.actionCard.type, "OPEN_KABIR_PACK");

  const startQuiz = MutateOrRecommendOutputSchema.parse(
    await mutate_study_plan_or_recommend_action.execute(
      {
        studentId: "rohan",
        action: { type: "START_QUIZ", subject: "OS", module: "Deadlocks" },
      },
      EXEC_OPTS
    )
  );
  assert.equal(startQuiz.actionCard.type, "START_QUIZ");

  const askUzi = MutateOrRecommendOutputSchema.parse(
    await mutate_study_plan_or_recommend_action.execute(
      {
        studentId: "rohan",
        action: {
          type: "ASK_UZI_RULE",
          topic: "ATKT Carry Forward Eligibility",
          question: "Can I appear for Sem 6 with 1 Sem 5 ATKT?",
        },
      },
      EXEC_OPTS
    )
  );
  assert.equal(askUzi.actionCard.type, "ASK_UZI_RULE");
  console.log("[PASS] 8. Verified all 5 action-card types");

  // 9. Unknown student ID
  await assert.rejects(
    async () =>
      await get_student_progress.execute({ studentId: "unknown" }, EXEC_OPTS),
    (err: unknown) => err instanceof AppError && err.code === "STUDENT_NOT_FOUND"
  );
  console.log("[PASS] 9. Unknown student ID returns STUDENT_NOT_FOUND");

  // 10. Unknown subject & unknown artifact ID
  await assert.rejects(
    async () =>
      await get_student_progress.execute(
        { studentId: "rohan", subject: "Quantum Physics" },
        EXEC_OPTS
      ),
    (err: unknown) => err instanceof AppError && err.code === "SUBJECT_NOT_FOUND"
  );
  await assert.rejects(
    async () =>
      await mutate_study_plan_or_recommend_action.execute(
        {
          studentId: "rohan",
          action: { type: "OPEN_PLUTO_NOTE", noteId: "missing-note-id" },
        },
        EXEC_OPTS
      ),
    (err: unknown) => err instanceof AppError && err.code === "ARTIFACT_NOT_FOUND"
  );
  console.log("[PASS] 10. Unknown subject and artifact ID return clear errors");

  // 11. Invalid tool inputs rejected
  await assert.rejects(
    async () =>
      await get_study_plan.execute(
        { studentId: "rohan", range: "invalid_range" as "today" },
        EXEC_OPTS
      ),
    (err: unknown) => err instanceof AppError && err.code === "INVALID_TOOL_INPUT"
  );
  console.log(
    "[PASS] 11. Invalid tool inputs rejected with INVALID_TOOL_INPUT"
  );

  // 12. Output schemas already validated at runtime and via .parse() above
  console.log("[PASS] 12. All tool outputs validated against Zod schemas");

  // 13. seed.json unchanged
  const seedAfter = await fs.readFile(seedPath, "utf-8");
  assert.equal(seedAfter, seedBefore, "seed.json must remain unchanged");
  console.log("[PASS] 13. Verified seed.json remained unchanged");

  // 14. Reset state after tests
  await resetState();
  const restoredPlan = GetStudyPlanOutputSchema.parse(
    await get_study_plan.execute(
      { studentId: "rohan", range: "3days" },
      EXEC_OPTS
    )
  );
  assert.equal(restoredPlan.upcomingTasks.length, 2);
  console.log("[PASS] 14. Reset state restored original demo data");

  console.log("\nAll 14 Phase 3 tool smoke tests passed!");
}

runToolSmokeTests().catch((err) => {
  console.error("Phase 3 smoke test failed:", err);
  process.exit(1);
});
