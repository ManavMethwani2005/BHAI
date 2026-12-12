process.env.BHAI_USE_JSON_DB = "true";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { resetState } from "../lib/agent/db";
import { KabirArtifactSchema } from "../lib/agent/schemas";
import {
  ConsultKabirOutputSchema,
  ConsultLilicOutputSchema,
  ConsultUziOutputSchema,
  createSpecialistTools,
  type HandoffEvent,
  SAMPLE_UNIVERSITY_RULES,
  type StructuredLlmRunner,
} from "../lib/agent/specialists";
import {
  get_agent_artifacts,
  GetAgentArtifactsOutputSchema,
} from "../lib/agent/tools";

const EXEC_OPTS = {
  toolCallId: "smoke-specialist-call",
  messages: [],
  context: {},
};

const mockLlmRunner: StructuredLlmRunner = async ({
  specialist,
  system,
  prompt,
  schema,
}) => {
  if (specialist === "uzi") {
    assert.ok(
      system.includes("SAMPLE / DEMONSTRATION KNOWLEDGE BASE"),
      "Uzi prompt must include sample KB"
    );

    if (prompt.toLowerCase().includes("hostel")) {
      return schema.parse({
        university: "Mumbai University",
        coveredInSampleKb: false,
        ruleReferences: [],
        answer:
          "This topic is not covered in the available sample university rules.",
      });
    }

    if (prompt.toLowerCase().includes("gtu")) {
      const gtuRule = SAMPLE_UNIVERSITY_RULES.find(
        (r) => r.ruleId === "GTU-PASS-01"
      )!;
      return schema.parse({
        university: "Gujarat Technological University",
        coveredInSampleKb: true,
        ruleReferences: [gtuRule.ruleId],
        answer: gtuRule.summary,
      });
    }

    const muRule = SAMPLE_UNIVERSITY_RULES.find(
      (r) => r.ruleId === "MU-ATKT-01"
    )!;
    return schema.parse({
      university: "Mumbai University",
      coveredInSampleKb: true,
      ruleReferences: [muRule.ruleId],
      answer: muRule.summary,
    });
  }

  if (specialist === "kabir") {
    const isPyq = prompt.includes("Material Type: PYQ-style");
    return schema.parse({
      title: isPyq
        ? "Operating Systems Deadlocks PYQ-Style Practice Set"
        : "Operating Systems Deadlocks QBank",
      questions: [
        {
          question:
            "State the four Coffman conditions required for a deadlock to occur.",
          difficulty: "easy",
          marks: 5,
          answerOrExplanation:
            "Mutual exclusion, hold and wait, no preemption, and circular wait.",
        },
        {
          question:
            "Explain how Banker's Algorithm checks whether a system state is safe.",
          difficulty: "medium",
          marks: 10,
          answerOrExplanation:
            "Simulates allocating resources using Work and Finish vectors to find a safe sequence.",
        },
      ],
    });
  }

  // Lilic
  return schema.parse({
    concept: "Banker's Algorithm",
    simpleExplanation:
      "A deadlock-avoidance check that tests if granting a resource request still leaves a safe order for all processes to finish.",
    detailedExplanation:
      "1. Maintain Available, Max, Allocation, and Need matrices. 2. Tentatively allocate requested resources. 3. Run the safety algorithm with Work = Available and Finish[i] = false to find a safe sequence.",
    example:
      "If 3 tape drives remain and Process P1 needs 2 while P2 needs 5, granting P1 first lets it finish and release its drives so P2 can complete.",
    keyTakeaways: [
      "Need = Max - Allocation",
      "A safe state guarantees no deadlock",
      "Unsafe state does not immediately mean deadlocked, but risks deadlock",
    ],
  });
};

async function runSpecialistSmokeTests() {
  console.log("Running Phase 4 specialist smoke tests...\n");

  // Provider-connection check (separated from mocked handler tests)
  const hasApiKey = Boolean(process.env.OPENROUTER_API_KEY?.trim());
  if (!hasApiKey) {
    console.log(
      "[SKIP] Live OpenRouter LLM test skipped (OPENROUTER_API_KEY is not set). Running deterministic mocked-LLM handler tests.\n"
    );
  } else {
    console.log(
      "[INFO] OPENROUTER_API_KEY detected; running mocked-LLM deterministic suite (live API calls tested separately).\n"
    );
  }

  const seedPath = path.join(process.cwd(), "data", "seed.json");
  const seedBefore = await fs.readFile(seedPath, "utf-8");

  await resetState();

  const handoffEvents: HandoffEvent[] = [];
  const { consult_uzi, consult_kabir, consult_lilic } = createSpecialistTools({
    llmRunner: mockLlmRunner,
    onHandoff: (event) => {
      handoffEvents.push(event);
    },
  });

  // 1. Uzi: sample MU ATKT question
  const uziMu = ConsultUziOutputSchema.parse(
    await consult_uzi.execute(
      {
        question: "How many ATKTs are allowed in Mumbai University?",
        university: "Mumbai University",
      },
      EXEC_OPTS
    )
  );
  assert.equal(uziMu.success, true);
  if (uziMu.success) {
    assert.equal(uziMu.specialist, "uzi");
    assert.equal(uziMu.isSampleData, true);
    assert.equal(uziMu.coveredInSampleKb, true);
    assert.ok(uziMu.ruleReferences.includes("MU-ATKT-01"));
  }
  console.log("[PASS] 1. Uzi answered sample MU ATKT question");

  // 2. Uzi: sample GTU passing criteria question
  const uziGtu = ConsultUziOutputSchema.parse(
    await consult_uzi.execute(
      {
        question: "What is the GTU passing criteria?",
        university: "Gujarat Technological University",
      },
      EXEC_OPTS
    )
  );
  assert.equal(uziGtu.success, true);
  if (uziGtu.success) {
    assert.equal(uziGtu.coveredInSampleKb, true);
    assert.ok(uziGtu.ruleReferences.includes("GTU-PASS-01"));
  }
  console.log("[PASS] 2. Uzi answered sample GTU passing criteria question");

  // 3 & 4. Uzi: uncovered question does not invent rules
  const uziUncovered = ConsultUziOutputSchema.parse(
    await consult_uzi.execute(
      {
        question: "What are the hostel curfew and mess refund rules?",
        university: "Mumbai University",
      },
      EXEC_OPTS
    )
  );
  assert.equal(uziUncovered.success, true);
  if (uziUncovered.success) {
    assert.equal(uziUncovered.coveredInSampleKb, false);
    assert.equal(uziUncovered.ruleReferences.length, 0);
  }
  console.log("[PASS] 3 & 4. Uzi refused to invent uncovered university rules");

  // 5, 6, 7, 8, 15. Kabir: Generate OS Deadlocks QBank for Rohan & verify persistence
  const kabirQbank = ConsultKabirOutputSchema.parse(
    await consult_kabir.execute(
      {
        studentId: "rohan",
        subject: "OS",
        module: "Deadlocks",
        type: "QBank",
      },
      EXEC_OPTS
    )
  );
  assert.equal(kabirQbank.success, true);
  let qbankArtifactId = "";
  if (kabirQbank.success) {
    assert.equal(kabirQbank.specialist, "kabir");
    qbankArtifactId = kabirQbank.artifactId;
    KabirArtifactSchema.parse(kabirQbank.artifact);
    assert.equal(kabirQbank.isAiGeneratedPractice, false);
  }

  const rohanArtifacts = GetAgentArtifactsOutputSchema.parse(
    await get_agent_artifacts.execute(
      { studentId: "rohan", subject: "Operating Systems" },
      EXEC_OPTS
    )
  );
  assert.ok(
    rohanArtifacts.kabir.qbanks.some((q) => q.id === qbankArtifactId),
    "Generated QBank must be persisted in state.json and returned by get_agent_artifacts"
  );
  console.log(
    `[PASS] 5-8 & 15. Kabir generated & persisted QBank (${qbankArtifactId})`
  );

  // 9. Kabir: PYQ-style questions labelled as AI-generated practice questions
  const kabirPyq = ConsultKabirOutputSchema.parse(
    await consult_kabir.execute(
      {
        studentId: "rohan",
        subject: "OS",
        module: "Deadlocks",
        type: "PYQ-style",
      },
      EXEC_OPTS
    )
  );
  assert.equal(kabirPyq.success, true);
  if (kabirPyq.success) {
    assert.notEqual(kabirPyq.artifactId, qbankArtifactId);
    assert.equal(kabirPyq.isAiGeneratedPractice, true);
    assert.match(kabirPyq.practiceLabel, /AI-generated practice/i);
  }
  console.log(
    "[PASS] 9. Kabir PYQ-style pack labelled as AI-generated practice questions"
  );

  // 10, 11, 12. Lilic: Explain Banker's Algorithm
  const lilicRes = ConsultLilicOutputSchema.parse(
    await consult_lilic.execute(
      {
        studentId: "rohan",
        subject: "Operating Systems",
        concept: "Banker's Algorithm",
      },
      EXEC_OPTS
    )
  );
  assert.equal(lilicRes.success, true);
  if (lilicRes.success) {
    assert.equal(lilicRes.specialist, "lilic");
    assert.equal(lilicRes.concept, "Banker's Algorithm");
    assert.ok(lilicRes.simpleExplanation.length > 0);
    assert.ok(lilicRes.detailedExplanation.length > 0);
    assert.ok(lilicRes.example.length > 0);
    assert.ok(lilicRes.keyTakeaways.length >= 1);
  }
  console.log("[PASS] 10-12. Lilic returned structured Banker's Algorithm explanation");

  // 13. Handoff events triggered for each specialist
  const startedSpecialists = new Set(
    handoffEvents
      .filter((e) => e.status === "started")
      .map((e) => e.specialist)
  );
  assert.ok(startedSpecialists.has("uzi"));
  assert.ok(startedSpecialists.has("kabir"));
  assert.ok(startedSpecialists.has("lilic"));
  console.log(
    `[PASS] 13. Handoff events triggered for all 3 specialists (${handoffEvents.length} total events)`
  );

  // 14. Invalid student ID handled gracefully without crashing
  const invalidStudentRes = ConsultLilicOutputSchema.parse(
    await consult_lilic.execute(
      {
        studentId: "invalid-student-id",
        subject: "OS",
        concept: "Deadlocks",
      },
      EXEC_OPTS
    )
  );
  assert.equal(invalidStudentRes.success, false);
  if (!invalidStudentRes.success) {
    assert.equal(invalidStudentRes.error.code, "STUDENT_NOT_FOUND");
  }
  console.log("[PASS] 14. Invalid student ID handled gracefully (STUDENT_NOT_FOUND)");

  // 16. seed.json unchanged
  const seedAfter = await fs.readFile(seedPath, "utf-8");
  assert.equal(seedAfter, seedBefore, "seed.json must remain unchanged");
  console.log("[PASS] 16. Verified seed.json remained unchanged");

  // 17. Reset state after tests
  await resetState();
  const afterReset = GetAgentArtifactsOutputSchema.parse(
    await get_agent_artifacts.execute(
      { studentId: "rohan", subject: "OS" },
      EXEC_OPTS
    )
  );
  assert.equal(afterReset.kabir.qbanks.length, 1);
  console.log("[PASS] 17. Reset state restored original demo data");

  console.log("\nAll 17 Phase 4 mocked-LLM specialist tests passed!");
}

runSpecialistSmokeTests().catch((err) => {
  console.error("Phase 4 smoke test failed:", err);
  process.exit(1);
});
