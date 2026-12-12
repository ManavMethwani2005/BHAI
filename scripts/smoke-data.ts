process.env.BHAI_USE_JSON_DB = "true";
import assert from "node:assert/strict";
import {
  getAllStudents,
  getDatabase,
  getStudentById,
  resetState,
  updateDatabase,
} from "../lib/agent/db";
import { AppError } from "../lib/utils/errors";

async function runSmokeTests() {
  console.log("Running Phase 2 data layer smoke tests...\n");

  // Ensure clean starting state
  await resetState();

  // 1. Load all three students
  const allStudents = await getAllStudents();
  assert.equal(allStudents.length, 3, "Expected exactly 3 students");
  console.log(
    `[PASS] 1. Loaded all 3 students: ${allStudents.map((s) => s.studentId).join(", ")}`
  );

  // 2. Fetch Rohan by ID
  const rohan = await getStudentById("rohan");
  assert.equal(rohan.studentId, "rohan");
  assert.equal(rohan.semester, 5);
  assert.equal(rohan.university, "Mumbai University");
  assert.equal(rohan.status, "At-risk student");
  assert.deepEqual(rohan.atktSubjects, ["Operating Systems"]);
  console.log("[PASS] 2. Fetched Rohan by ID");

  // 3. Fetch Priya by ID
  const priya = await getStudentById("priya");
  assert.equal(priya.studentId, "priya");
  assert.equal(priya.semester, 6);
  assert.equal(priya.atktSubjects.length, 2);
  const priyaArtifactsCount = priya.subjects.reduce(
    (sum, s) =>
      sum +
      s.savedArtifacts.plutoNotes.length +
      s.savedArtifacts.kabirPacks.length +
      s.savedArtifacts.lilicDoubts.length,
    0
  );
  assert.equal(priyaArtifactsCount, 0, "Priya should have no initial artifacts");
  console.log("[PASS] 3. Fetched Priya by ID");

  // 4. Fetch Arjun by ID
  const arjun = await getStudentById("arjun");
  assert.equal(arjun.studentId, "arjun");
  assert.equal(arjun.semester, 7);
  assert.equal(arjun.status, "Exam-week student");
  assert.equal(arjun.atktSubjects.length, 0);
  console.log("[PASS] 4. Fetched Arjun by ID");

  // 5. Verify Rohan's exact required academic figures
  const os = rohan.subjects.find((s) => s.subjectId === "os");
  assert.ok(os, "Rohan must have Operating Systems subject");
  assert.equal(os.materialProgress.bhNotes.completionPercentage, 42);
  assert.equal(os.materialProgress.bhNotes.remaining, 18);
  assert.equal(os.materialProgress.pyqs.completed, 0);
  assert.equal(os.materialProgress.pyqs.total, 3);

  const deadlocksQuiz = os.performance.quizScores.find((q) =>
    q.moduleName.includes("Deadlocks")
  );
  const memQuiz = os.performance.quizScores.find((q) =>
    q.moduleName.includes("Memory Management")
  );
  assert.equal(deadlocksQuiz?.score, 30);
  assert.equal(memQuiz?.score, 45);

  const kabirDeadlocks = os.savedArtifacts.kabirPacks.find(
    (k) => k.type === "qbank" && k.moduleName === "Deadlocks"
  );
  assert.ok(kabirDeadlocks, "Rohan must have existing Kabir QBank on Deadlocks");

  const plutoBanker = os.savedArtifacts.plutoNotes.find(
    (n) => n.title === "Banker's Algorithm"
  );
  assert.ok(plutoBanker, "Rohan must have Banker's Algorithm Pluto note");
  assert.equal(plutoBanker.savedAt, "2026-12-10");

  const overdueTasks = rohan.studyPlan.filter((t) => t.status === "overdue");
  assert.equal(overdueTasks.length, 1, "Rohan must have exactly 1 overdue task");

  const osExam = rohan.exams.find((e) => e.subjectId === "os");
  assert.equal(osExam?.daysRemaining, 4);
  assert.ok(
    rohan.availableStudySlots.length > 0,
    "Rohan must have available study slots"
  );
  console.log("[PASS] 5. Verified Rohan's exact required academic figures");

  // 6. Verify material completion calculations
  for (const student of allStudents) {
    assert.equal(student.subjects.length, 3, `${student.studentId} must have 3 subjects`);
    for (const subject of student.subjects) {
      const categories = [
        subject.materialProgress.bhNotes,
        subject.materialProgress.pyqs,
        subject.materialProgress.vivaImps,
        subject.materialProgress.qbanks,
      ];
      for (const cat of categories) {
        assert.equal(cat.remaining, cat.total - cat.completed);
        const expectedPct =
          cat.total === 0 ? 0 : Math.round((cat.completed / cat.total) * 100);
        assert.equal(cat.completionPercentage, expectedPct);
      }
    }
  }
  console.log("[PASS] 6. Verified material completion calculations for all students");

  // 7. Verify artifact IDs are unique
  const artifactIds = new Set<string>();
  for (const student of allStudents) {
    for (const subject of student.subjects) {
      const all = [
        ...subject.savedArtifacts.plutoNotes,
        ...subject.savedArtifacts.kabirPacks,
        ...subject.savedArtifacts.lilicDoubts,
      ];
      for (const item of all) {
        assert.ok(!artifactIds.has(item.id), `Duplicate artifact ID: ${item.id}`);
        artifactIds.add(item.id);
      }
    }
  }
  console.log(`[PASS] 7. Verified all ${artifactIds.size} artifact IDs are unique`);

  // 8. Verify invalid student IDs return clear errors
  let invalidCaught = false;
  try {
    await getStudentById("nonexistent-student");
  } catch (error) {
    invalidCaught = true;
    assert.ok(error instanceof AppError, "Expected AppError instance");
    assert.equal(error.code, "STUDENT_NOT_FOUND");
    assert.equal(error.statusCode, 404);
    assert.match(error.message, /Unknown student ID/);
  }
  assert.ok(invalidCaught, "Expected getStudentById to throw for unknown ID");
  console.log("[PASS] 8. Verified invalid student IDs return clear AppError");

  // 9. Verify resetState() restores the original seed data
  const dbBefore = await getDatabase();
  const mutatedDb = structuredClone(dbBefore);
  mutatedDb.students[0].studyPlan[0].status = "completed";
  await updateDatabase(mutatedDb);

  const rohanMutated = await getStudentById("rohan");
  assert.equal(rohanMutated.studyPlan[0].status, "completed");

  await resetState();
  const rohanRestored = await getStudentById("rohan");
  assert.equal(rohanRestored.studyPlan[0].status, "overdue");
  console.log("[PASS] 9. Verified resetState() restores original seed data");

  console.log("\nAll 9 Phase 2 smoke tests passed!");
}

runSmokeTests().catch((err) => {
  console.error("Smoke test failed:", err);
  process.exit(1);
});
