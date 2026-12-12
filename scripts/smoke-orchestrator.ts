process.env.BHAI_USE_JSON_DB = "true";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { MockLanguageModelV3, simulateReadableStream } from "ai/test";
import { clearChatHistory, getChatHistory, resetState } from "../lib/agent/db";
import {
  MAX_AGENT_STEPS,
  runBhaiOrchestrator,
  ValidatedActionCardSchema,
} from "../lib/agent/orchestrator";
import {
  SAMPLE_UNIVERSITY_RULES,
  type StructuredLlmRunner,
} from "../lib/agent/specialists";
import { get_study_plan, GetStudyPlanOutputSchema } from "../lib/agent/tools";
import { TurnTraceSchema } from "../lib/agent/trace";
import { AppError } from "../lib/utils/errors";

const mockSpecialistRunner: StructuredLlmRunner = async ({
  specialist,
  schema,
}) => {
  if (specialist === "uzi") {
    const rule = SAMPLE_UNIVERSITY_RULES[0];
    return schema.parse({
      university: rule.university,
      coveredInSampleKb: true,
      ruleReferences: [rule.ruleId],
      answer: rule.summary,
    });
  }
  if (specialist === "kabir") {
    return schema.parse({
      title: "DBMS Normalization Important Questions",
      questions: [
        {
          question: "Explain BCNF with an example.",
          difficulty: "medium",
          marks: 8,
          answerOrExplanation:
            "A relation is in BCNF if for every functional dependency X -> Y, X is a superkey.",
        },
      ],
    });
  }
  return schema.parse({
    concept: "Deadlocks",
    simpleExplanation:
      "A deadlock occurs when processes wait forever for resources held by each other.",
    detailedExplanation:
      "Four Coffman conditions must hold simultaneously: mutual exclusion, hold and wait, no preemption, and circular wait.",
    example: "Process A holds Printer and waits for Scanner; Process B holds Scanner and waits for Printer.",
    keyTakeaways: ["Break any one Coffman condition to prevent deadlock."],
  });
};

type ToolCallSpec = {
  toolCallId: string;
  toolName: string;
  input: Record<string, unknown>;
};

function createStepMockModel(params: {
  toolCallsSequence?: ToolCallSpec[][];
  finalText: string;
  alwaysCallTool?: ToolCallSpec;
}) {
  let stepIndex = 0;

  return new MockLanguageModelV3({
    doStream: async () => {
      if (params.alwaysCallTool) {
        stepIndex += 1;
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: "tool-call",
                toolCallId: `${params.alwaysCallTool.toolCallId}-${stepIndex}`,
                toolName: params.alwaysCallTool.toolName,
                input: JSON.stringify(params.alwaysCallTool.input),
              },
              {
                type: "finish",
                finishReason: { unified: "tool-calls", raw: "tool-calls" },
                usage: {
                  inputTokens: { total: 50, noCache: 50, cacheRead: 0, cacheWrite: 0 },
                  outputTokens: { total: 20, text: 20, reasoning: 0 },
                },
              },
            ],
          }),
        };
      }

      const calls = params.toolCallsSequence?.[stepIndex] ?? [];
      stepIndex += 1;

      if (calls.length > 0) {
        return {
          stream: simulateReadableStream({
            chunks: [
              ...calls.map((c) => ({
                type: "tool-call" as const,
                toolCallId: c.toolCallId,
                toolName: c.toolName,
                input: JSON.stringify(c.input),
              })),
              {
                type: "finish" as const,
                finishReason: { unified: "tool-calls", raw: "tool-calls" },
                usage: {
                  inputTokens: { total: 120, noCache: 120, cacheRead: 0, cacheWrite: 0 },
                  outputTokens: { total: 40, text: 40, reasoning: 0 },
                },
              },
            ],
          }),
        };
      }

      return {
        stream: simulateReadableStream({
          chunks: [
            { type: "text-start", id: "t-1" },
            { type: "text-delta", id: "t-1", delta: params.finalText },
            { type: "text-end", id: "t-1" },
            {
              type: "finish",
              finishReason: { unified: "stop", raw: "stop" },
              usage: {
                inputTokens: { total: 200, noCache: 200, cacheRead: 0, cacheWrite: 0 },
                outputTokens: { total: 80, text: 80, reasoning: 0 },
              },
            },
          ],
        }),
      };
    },
  });
}

async function consumeSseResponse(response: Response): Promise<string> {
  assert.ok(response.body, "Expected streaming response body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let output = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    output += decoder.decode(value, { stream: true });
  }
  return output;
}

async function runOrchestratorSmokeTests() {
  console.log("Running Phase 6 orchestrator smoke tests...\n");

  const hasApiKey = Boolean(process.env.OPENROUTER_API_KEY?.trim());
  console.log(
    hasApiKey
      ? "[INFO] OPENROUTER_API_KEY detected; running deterministic mocked-model orchestrator tests.\n"
      : "[SKIP] Live OpenRouter API tests skipped (OPENROUTER_API_KEY not set). Running deterministic mocked-model tests.\n"
  );

  const seedPath = path.join(process.cwd(), "data", "seed.json");
  const seedBefore = await fs.readFile(seedPath, "utf-8");

  await resetState();

  // 1 & 16. Valid chat request and streaming response
  const basicRun = await runBhaiOrchestrator(
    { studentId: "rohan", message: "Hello Bhai" },
    {
      modelFactory: () =>
        createStepMockModel({
          finalText: "Hey Rohan! Let's focus on your Operating Systems ATKT.",
        }),
    }
  );
  const basicSse = await consumeSseResponse(basicRun.response);
  assert.equal(basicRun.response.status, 200);
  assert.ok(basicSse.includes("Operating Systems ATKT"));
  assert.ok(basicSse.includes("data-trace"));
  TurnTraceSchema.parse(basicRun.getTrace());
  console.log("[PASS] 1 & 16. Valid chat request streamed UIMessage SSE + trace");

  // 2. Unknown student ID
  await assert.rejects(
    async () =>
      runBhaiOrchestrator(
        { studentId: "unknown-student", message: "Hi" },
        { modelFactory: () => createStepMockModel({ finalText: "hi" }) }
      ),
    (err: unknown) => err instanceof AppError && err.code === "STUDENT_NOT_FOUND"
  );
  console.log("[PASS] 2. Unknown student ID rejected with STUDENT_NOT_FOUND");

  // 3. Empty or invalid message
  await assert.rejects(
    async () =>
      runBhaiOrchestrator(
        { studentId: "rohan", message: "   " },
        { modelFactory: () => createStepMockModel({ finalText: "hi" }) }
      ),
    (err: unknown) => err instanceof AppError && err.code === "INVALID_CHAT_REQUEST"
  );
  console.log("[PASS] 3. Empty message rejected with INVALID_CHAT_REQUEST");

  // 4 & 5. Progress + Weak topics query
  const diagRun = await runBhaiOrchestrator(
    { studentId: "rohan", message: "Where am I weak right now in OS?" },
    {
      modelFactory: () =>
        createStepMockModel({
          toolCallsSequence: [
            [
              {
                toolCallId: "tc-prog",
                toolName: "get_student_progress",
                input: { studentId: "rohan", subject: "OS" },
              },
              {
                toolCallId: "tc-weak",
                toolName: "get_weak_topics",
                input: { studentId: "rohan", subject: "OS" },
              },
            ],
          ],
          finalText: "OS BH Notes are at 42% (18 pages left). Deadlocks is at 30% and Memory Management at 45%.",
        }),
    }
  );
  await consumeSseResponse(diagRun.response);
  const diagTrace = TurnTraceSchema.parse(diagRun.getTrace());
  assert.ok(diagTrace.toolsCalled.some((t) => t.name === "get_student_progress" && t.ok));
  assert.ok(diagTrace.toolsCalled.some((t) => t.name === "get_weak_topics" && t.ok));
  console.log("[PASS] 4 & 5. Progress & weak-topic tools invoked and traced");

  // 6 & 18. Existing artifact query (Rohan has saved artifacts; Priya has 0)
  const priyaArtifactRun = await runBhaiOrchestrator(
    { studentId: "priya", message: "What notes or Kabir packs have I already made?" },
    {
      modelFactory: () =>
        createStepMockModel({
          toolCallsSequence: [
            [
              {
                toolCallId: "tc-art-priya",
                toolName: "get_agent_artifacts",
                input: { studentId: "priya" },
              },
            ],
          ],
          finalText: "You currently have 0 saved Pluto notes, Kabir packs, or Lilic doubts.",
        }),
    }
  );
  const priyaSse = await consumeSseResponse(priyaArtifactRun.response);
  assert.ok(priyaSse.includes("0 saved Pluto notes"));
  console.log("[PASS] 6 & 18. Existing artifacts retrieved without fabricating data");

  // 7. Concept query hands off to Lilic
  const lilicRun = await runBhaiOrchestrator(
    { studentId: "rohan", message: "Explain deadlocks simply" },
    {
      specialistLlmRunner: mockSpecialistRunner,
      modelFactory: () =>
        createStepMockModel({
          toolCallsSequence: [
            [
              {
                toolCallId: "tc-lilic",
                toolName: "consult_lilic",
                input: {
                  studentId: "rohan",
                  subject: "OS",
                  concept: "Deadlocks",
                },
              },
            ],
          ],
          finalText: "Lilic explained Deadlocks and the 4 Coffman conditions.",
        }),
    }
  );
  const lilicSse = await consumeSseResponse(lilicRun.response);
  assert.ok(lilicSse.includes("data-handoff"));
  assert.ok(lilicRun.getHandoffs().some((h) => h.specialist === "lilic" && h.status === "completed"));
  console.log("[PASS] 7. Concept query handed off to Lilic with handoff events");

  // 8. Question-generation query hands off to Kabir
  const kabirRun = await runBhaiOrchestrator(
    { studentId: "rohan", message: "Generate important questions for DBMS" },
    {
      specialistLlmRunner: mockSpecialistRunner,
      modelFactory: () =>
        createStepMockModel({
          toolCallsSequence: [
            [
              {
                toolCallId: "tc-kabir",
                toolName: "consult_kabir",
                input: {
                  studentId: "rohan",
                  subject: "DBMS",
                  module: "Normalization",
                  type: "IMP",
                },
              },
            ],
          ],
          finalText: "Kabir generated and saved your DBMS Normalization IMPs.",
        }),
    }
  );
  await consumeSseResponse(kabirRun.response);
  assert.ok(kabirRun.getHandoffs().some((h) => h.specialist === "kabir" && h.status === "completed"));
  console.log("[PASS] 8. Question-generation handed off to Kabir");

  // 9. ATKT query hands off to Uzi
  const uziRun = await runBhaiOrchestrator(
    { studentId: "rohan", message: "Can I clear my ATKT?" },
    {
      specialistLlmRunner: mockSpecialistRunner,
      modelFactory: () =>
        createStepMockModel({
          toolCallsSequence: [
            [
              {
                toolCallId: "tc-uzi",
                toolName: "consult_uzi",
                input: {
                  question: "How many ATKTs are allowed in Mumbai University?",
                  university: "Mumbai University",
                },
              },
            ],
          ],
          finalText: "Per sample MU rules (demonstration data), up to 2 ATKTs are allowed.",
        }),
    }
  );
  await consumeSseResponse(uziRun.response);
  assert.ok(uziRun.getHandoffs().some((h) => h.specialist === "uzi" && h.status === "completed"));
  console.log("[PASS] 9. ATKT query handed off to Uzi");

  // 10, 11, 12. Study plan retrieval + SCHEDULE_REVISION mutation + Action Card validation
  const planRun = await runBhaiOrchestrator(
    { studentId: "rohan", message: "Plan my next 3 days for Operating Systems" },
    {
      modelFactory: () =>
        createStepMockModel({
          toolCallsSequence: [
            [
              {
                toolCallId: "tc-plan",
                toolName: "get_study_plan",
                input: { studentId: "rohan", range: "3days" },
              },
            ],
            [
              {
                toolCallId: "tc-sched",
                toolName: "mutate_study_plan_or_recommend_action",
                input: {
                  studentId: "rohan",
                  action: {
                    type: "SCHEDULE_REVISION",
                    subject: "OS",
                    module: "Deadlocks",
                    taskTitle: "Orchestrated Deadlocks Recovery",
                    scheduledDate: "2026-12-13",
                    durationMinutes: 90,
                    priority: "high",
                  },
                },
              },
              {
                toolCallId: "tc-open",
                toolName: "mutate_study_plan_or_recommend_action",
                input: {
                  studentId: "rohan",
                  action: {
                    type: "OPEN_PLUTO_NOTE",
                    noteId: "pluto-rohan-os-1",
                  },
                },
              },
            ],
          ],
          finalText: "I checked your 3-day plan and scheduled Deadlocks recovery.",
        }),
    }
  );
  const planSse = await consumeSseResponse(planRun.response);
  assert.ok(planSse.includes("data-action-cards"));
  const cards = planRun.getActionCards();
  assert.equal(cards.length, 2);
  cards.forEach((c) => ValidatedActionCardSchema.parse(c));
  const schedCard = cards.find((c) => c.type === "SCHEDULE_REVISION");
  const openCard = cards.find((c) => c.type === "OPEN_PLUTO_NOTE");
  assert.equal(schedCard?.status, "persisted");
  assert.equal(openCard?.status, "existing_artifact");

  const updatedPlan = GetStudyPlanOutputSchema.parse(
    await get_study_plan.execute(
      { studentId: "rohan", range: "3days" },
      { toolCallId: "verify-plan", messages: [], context: {} }
    )
  );
  assert.ok(
    updatedPlan.upcomingTasks.some(
      (t) => t.title === "Orchestrated Deadlocks Recovery"
    )
  );
  console.log("[PASS] 10-12. Study plan retrieved, mutated in state.json, and Action Cards validated");

  // 13. Tool failure handled gracefully
  const toolFailRun = await runBhaiOrchestrator(
    { studentId: "rohan", message: "Check Quantum Physics progress" },
    {
      modelFactory: () =>
        createStepMockModel({
          toolCallsSequence: [
            [
              {
                toolCallId: "tc-bad-sub",
                toolName: "get_student_progress",
                input: { studentId: "rohan", subject: "Quantum Physics" },
              },
            ],
          ],
          finalText: "Quantum Physics is not one of your enrolled subjects.",
        }),
    }
  );
  await consumeSseResponse(toolFailRun.response);
  const failTrace = TurnTraceSchema.parse(toolFailRun.getTrace());
  assert.ok(failTrace.toolsCalled.some((t) => t.name === "get_student_progress" && t.ok === false));
  console.log("[PASS] 13. Tool failure recorded in trace without crashing stream");

  // 14 & 15. Simulated primary failure -> fallback model & trace verification
  const simRun = await runBhaiOrchestrator(
    { studentId: "rohan", message: "Quick status?", simulateFailure: true },
    {
      modelFactory: (modelId) =>
        createStepMockModel({
          finalText: `Fallback response from ${modelId}`,
        }),
    }
  );
  const simSse = await consumeSseResponse(simRun.response);
  const simTrace = TurnTraceSchema.parse(simRun.getTrace());
  assert.equal(simTrace.fallbackTriggered, true);
  assert.ok(simSse.includes("Fallback response from"));
  console.log(`[PASS] 14 & 15. Simulated failure fell back to ${simTrace.modelUsed}`);

  // 17. Maximum agent-step limit prevents endless tool loops
  const loopLimit = 2;
  const loopRun = await runBhaiOrchestrator(
    { studentId: "rohan", message: "Loop test" },
    {
      maxSteps: loopLimit,
      modelFactory: () =>
        createStepMockModel({
          alwaysCallTool: {
            toolCallId: "loop-tc",
            toolName: "get_student_progress",
            input: { studentId: "rohan", subject: "OS" },
          },
          finalText: "unreachable",
        }),
    }
  );
  await consumeSseResponse(loopRun.response);
  const loopTrace = TurnTraceSchema.parse(loopRun.getTrace());
  assert.equal(
    loopTrace.toolsCalled.length,
    loopLimit,
    `Expected maxSteps=${loopLimit} (default MAX_AGENT_STEPS=${MAX_AGENT_STEPS}) to stop loop`
  );
  console.log(`[PASS] 17. Max agent-step limit (${loopLimit}) prevented infinite tool loop`);

  // 19. Regression: Primary executes mutation tool, then fails before text -> NO duplicate fallback
  await resetState();
  let fallbackCalledAfterMutation = false;
  const uniqueMutationTitle = "Single-Execution Guard Task";
  let mutStep = 0;

  const mutFailRun = await runBhaiOrchestrator(
    { studentId: "rohan", message: "Schedule a Deadlocks revision task" },
    {
      modelFactory: (modelId) => {
        if (modelId !== "openai/gpt-4o-mini") {
          fallbackCalledAfterMutation = true;
        }
        return new MockLanguageModelV3({
          doStream: async () => {
            mutStep += 1;
            if (mutStep === 1) {
              return {
                stream: simulateReadableStream({
                  chunks: [
                    {
                      type: "tool-call",
                      toolCallId: "tc-mut-once",
                      toolName: "mutate_study_plan_or_recommend_action",
                      input: JSON.stringify({
                        studentId: "rohan",
                        action: {
                          type: "SCHEDULE_REVISION",
                          subject: "OS",
                          module: "Deadlocks",
                          taskTitle: uniqueMutationTitle,
                          scheduledDate: "2026-12-13",
                          durationMinutes: 60,
                          priority: "high",
                        },
                      }),
                    },
                    {
                      type: "finish",
                      finishReason: { unified: "tool-calls", raw: "tool-calls" },
                      usage: {
                        inputTokens: { total: 40, noCache: 40, cacheRead: 0, cacheWrite: 0 },
                        outputTokens: { total: 20, text: 20, reasoning: 0 },
                      },
                    },
                  ],
                }),
              };
            }
            throw new Error("Primary failed on step 2 before text");
          },
        });
      },
    }
  );
  const mutFailSse = await consumeSseResponse(mutFailRun.response);
  const mutFailTrace = TurnTraceSchema.parse(mutFailRun.getTrace());
  assert.equal(fallbackCalledAfterMutation, false, "Must NOT invoke fallback after tool side effect");
  assert.equal(mutFailTrace.fallbackTriggered, false);
  assert.equal(mutFailTrace.modelUsed, "openai/gpt-4o-mini");
  assert.equal(
    mutFailTrace.toolsCalled.filter((t) => t.name === "mutate_study_plan_or_recommend_action").length,
    1
  );
  assert.ok(mutFailSse.includes('"type":"error"'));
  const planAfterMutFail = GetStudyPlanOutputSchema.parse(
    await get_study_plan.execute(
      { studentId: "rohan", range: "3days" },
      { toolCallId: "check-once", messages: [], context: {} }
    )
  );
  assert.equal(
    planAfterMutFail.upcomingTasks.filter((t) => t.title === uniqueMutationTitle).length,
    1,
    "Mutation must occur at most once"
  );
  console.log("[PASS] 19. Prevented duplicate tool mutation during fallback");

  // 20. Regression: Timeout before first token -> safe fallback
  const preTokenTimeoutRun = await runBhaiOrchestrator(
    { studentId: "rohan", message: "First token timeout test" },
    {
      timeoutMs: 35,
      modelFactory: (modelId) => {
        if (modelId === "openai/gpt-4o-mini") {
          return new MockLanguageModelV3({
            doStream: async () => ({
              stream: new ReadableStream({
                start() {
                  // Never enqueue any chunk -> simulates stalled first token
                },
              }),
            }),
          });
        }
        return createStepMockModel({
          finalText: "Recovered cleanly on fallback after first-token timeout.",
        });
      },
    }
  );
  const preTokenSse = await consumeSseResponse(preTokenTimeoutRun.response);
  const preTokenTrace = TurnTraceSchema.parse(preTokenTimeoutRun.getTrace());
  assert.equal(preTokenTrace.fallbackTriggered, true);
  assert.equal(preTokenTrace.modelUsed, "google/gemini-2.0-flash-001");
  assert.ok(preTokenSse.includes("Recovered cleanly on fallback"));
  console.log("[PASS] 20. First-token timeout safely triggered fallback");

  // 21. Regression: Stall after initial token -> timeout interrupts WITHOUT restarting
  let fallbackCalledAfterPartial = false;
  const midStreamStallRun = await runBhaiOrchestrator(
    { studentId: "rohan", message: "Mid-stream stall test" },
    {
      timeoutMs: 35,
      modelFactory: (modelId) => {
        if (modelId !== "openai/gpt-4o-mini") {
          fallbackCalledAfterPartial = true;
        }
        return new MockLanguageModelV3({
          doStream: async () => ({
            stream: new ReadableStream({
              start(controller) {
                controller.enqueue({ type: "text-start", id: "t-stall" });
                controller.enqueue({ type: "text-delta", id: "t-stall", delta: "Partial " });
                // Stall indefinitely before text-end/finish
              },
            }),
          }),
        });
      },
    }
  );
  const midStallSse = await consumeSseResponse(midStreamStallRun.response);
  const midStallTrace = TurnTraceSchema.parse(midStreamStallRun.getTrace());
  assert.equal(fallbackCalledAfterPartial, false, "Must NOT restart after partial tokens");
  assert.equal(midStallTrace.fallbackTriggered, false);
  assert.ok(midStallSse.includes("Partial "));
  assert.ok(midStallSse.includes("timed out"));
  console.log("[PASS] 21. Mid-stream stall timed out cleanly without restarting");

  // 22. Regression: Client abort cancels stream without triggering fallback
  const abortController = new AbortController();
  let fallbackCalledOnAbort = false;
  const abortRun = await runBhaiOrchestrator(
    { studentId: "rohan", message: "Client abort test" },
    {
      abortSignal: abortController.signal,
      modelFactory: (modelId) => {
        if (modelId !== "openai/gpt-4o-mini") {
          fallbackCalledOnAbort = true;
        }
        return new MockLanguageModelV3({
          doStream: async () => ({
            stream: new ReadableStream({
              start() {
                setTimeout(() => abortController.abort(), 15);
              },
            }),
          }),
        });
      },
    }
  );
  const abortSse = await consumeSseResponse(abortRun.response);
  const abortTrace = TurnTraceSchema.parse(abortRun.getTrace());
  assert.equal(fallbackCalledOnAbort, false, "Client abort must NOT trigger fallback");
  assert.equal(abortTrace.fallbackTriggered, false);
  assert.ok(abortSse.includes("Request cancelled by client"));
  console.log("[PASS] 22. Client abort cancelled stream cleanly without fallback");

  // 23. Phase 9: Interrupted stream preserves partial content & duplicate IDs do not duplicate rows
  await clearChatHistory("arjun");
  const partialRun = await runBhaiOrchestrator(
    {
      studentId: "arjun",
      message: "Partial persist test",
      userMessageId: "orch-u-1",
      assistantMessageId: "orch-a-1",
    },
    {
      timeoutMs: 35,
      modelFactory: () =>
        new MockLanguageModelV3({
          doStream: async () => ({
            stream: new ReadableStream({
              start(controller) {
                controller.enqueue({ type: "text-start", id: "t-p" });
                controller.enqueue({
                  type: "text-delta",
                  id: "t-p",
                  delta: "Saved partial content ",
                });
              },
            }),
          }),
        }),
    }
  );
  await consumeSseResponse(partialRun.response);

  // Re-run with the exact same IDs to verify no duplicate rows are created
  const dupRun = await runBhaiOrchestrator(
    {
      studentId: "arjun",
      message: "Partial persist test",
      userMessageId: "orch-u-1",
      assistantMessageId: "orch-a-1",
    },
    {
      modelFactory: () =>
        createStepMockModel({ finalText: "Should not overwrite" }),
    }
  );
  await consumeSseResponse(dupRun.response);

  const arjunHistory = await getChatHistory("arjun");
  assert.equal(arjunHistory.length, 2, "Duplicate IDs must not create duplicate rows");
  assert.equal(arjunHistory[0].id, "orch-u-1");
  assert.equal(arjunHistory[1].id, "orch-a-1");
  assert.equal(arjunHistory[1].content, "Saved partial content ");
  assert.ok(arjunHistory[1].error?.includes("timed out"));
  await clearChatHistory("arjun");
  await clearChatHistory("rohan");
  await clearChatHistory("priya");
  console.log("[PASS] 23. Interrupted stream persisted partial content & prevented duplicate IDs");

  // Verify seed.json untouched & reset state
  const seedAfter = await fs.readFile(seedPath, "utf-8");
  assert.equal(seedAfter, seedBefore, "seed.json must remain unchanged");
  await resetState();
  console.log("\nAll 23 Phase 6+9 orchestrator smoke tests passed!");
}

runOrchestratorSmokeTests().catch((err) => {
  console.error("Phase 6 smoke test failed:", err);
  process.exit(1);
});
