process.env.BHAI_USE_JSON_DB = "true";
import assert from "node:assert/strict";
import { resetState } from "../lib/agent/db";
import { executeWithReliability } from "../lib/agent/llm";
import {
  ConsultUziOutputSchema,
  createSpecialistTools,
  type HandoffEvent,
  SAMPLE_UNIVERSITY_RULES,
  type StructuredLlmRunner,
} from "../lib/agent/specialists";
import { createBackendTools } from "../lib/agent/tools";
import {
  calculateEstimatedCostUsd,
  createTraceCollector,
  extractTokenUsage,
  TurnTraceSchema,
} from "../lib/agent/trace";
import { AppError } from "../lib/utils/errors";

const EXEC_OPTS = {
  toolCallId: "smoke-reliability-call",
  messages: [],
  context: {},
};

const PRIMARY = "openai/gpt-4o-mini";
const FALLBACK = "google/gemini-2.0-flash-001";

async function runReliabilitySmokeTests() {
  console.log("Running Phase 5 reliability & tracing smoke tests...\n");

  const hasApiKey = Boolean(process.env.OPENROUTER_API_KEY?.trim());
  console.log(
    hasApiKey
      ? "[INFO] OPENROUTER_API_KEY detected; running deterministic mocked-provider reliability tests.\n"
      : "[SKIP] Live OpenRouter API tests skipped (OPENROUTER_API_KEY not set). Running deterministic mocked-provider tests.\n"
  );

  await resetState();

  // 1, 8, 9. Primary model success
  const primarySuccess = await executeWithReliability({
    primaryModel: PRIMARY,
    fallbackModel: FALLBACK,
    modelFactory: () => null,
    executeModel: async ({ modelId }) => ({ text: `ok-from-${modelId}` }),
  });
  assert.equal(primarySuccess.result.text, `ok-from-${PRIMARY}`);
  assert.equal(primarySuccess.modelUsed, PRIMARY);
  assert.equal(primarySuccess.fallbackTriggered, false);
  assert.equal(primarySuccess.attempts, 1);
  console.log("[PASS] 1, 8, 9. Primary model success (attempts=1, fallbackTriggered=false)");

  // 2. Primary model timeout -> fallback succeeds
  const timeoutFallback = await executeWithReliability({
    primaryModel: PRIMARY,
    fallbackModel: FALLBACK,
    timeoutMs: 25,
    modelFactory: () => null,
    executeModel: async ({ modelId, abortSignal }) => {
      if (modelId === PRIMARY) {
        await new Promise((resolve, reject) => {
          const t = setTimeout(resolve, 200);
          abortSignal.addEventListener(
            "abort",
            () => {
              clearTimeout(t);
              reject(abortSignal.reason ?? new Error("Aborted"));
            },
            { once: true }
          );
        });
      }
      return `recovered-on-${modelId}`;
    },
  });
  assert.equal(timeoutFallback.result, `recovered-on-${FALLBACK}`);
  assert.equal(timeoutFallback.modelUsed, FALLBACK);
  assert.equal(timeoutFallback.fallbackTriggered, true);
  assert.equal(timeoutFallback.attempts, 2);
  console.log("[PASS] 2. Primary timeout triggered AbortController and fell back");

  // 3. HTTP 429 fallback behavior
  const rateLimitFallback = await executeWithReliability({
    primaryModel: PRIMARY,
    fallbackModel: FALLBACK,
    modelFactory: () => null,
    executeModel: async ({ modelId }) => {
      if (modelId === PRIMARY) {
        throw new AppError("HTTP 429 Too Many Requests", {
          statusCode: 429,
          code: "RATE_LIMIT",
        });
      }
      return `ok-${modelId}`;
    },
  });
  assert.equal(rateLimitFallback.modelUsed, FALLBACK);
  assert.equal(rateLimitFallback.fallbackTriggered, true);
  console.log("[PASS] 3. HTTP 429 triggered automatic fallback");

  // 4 & 6. Primary model error & unusable response fallback
  const errorFallback = await executeWithReliability<string>({
    primaryModel: PRIMARY,
    fallbackModel: FALLBACK,
    modelFactory: () => null,
    isUsableResponse: (val) => val.trim().length > 0,
    executeModel: async ({ modelId }) => {
      if (modelId === PRIMARY) return "   "; // unusable empty response
      return "usable-fallback-response";
    },
  });
  assert.equal(errorFallback.result, "usable-fallback-response");
  assert.equal(errorFallback.modelUsed, FALLBACK);
  assert.equal(errorFallback.fallbackTriggered, true);
  console.log("[PASS] 4 & 6. Unusable primary response triggered fallback");

  // 5. Simulated primary failure (request option + env var)
  let primaryCalledDuringSim = false;
  const simOptionResult = await executeWithReliability({
    primaryModel: PRIMARY,
    fallbackModel: FALLBACK,
    simulateFailure: true,
    modelFactory: () => null,
    executeModel: async ({ modelId }) => {
      if (modelId === PRIMARY) primaryCalledDuringSim = true;
      return `sim-ok-${modelId}`;
    },
  });
  assert.equal(primaryCalledDuringSim, false);
  assert.equal(simOptionResult.modelUsed, FALLBACK);
  assert.equal(simOptionResult.fallbackTriggered, true);
  assert.equal(simOptionResult.attempts, 1);

  const prevSimEnv = process.env.SIMULATE_PRIMARY_FAILURE;
  process.env.SIMULATE_PRIMARY_FAILURE = "true";
  try {
    const simEnvResult = await executeWithReliability({
      primaryModel: PRIMARY,
      fallbackModel: FALLBACK,
      modelFactory: () => null,
      executeModel: async ({ modelId }) => `sim-env-${modelId}`,
    });
    assert.equal(simEnvResult.modelUsed, FALLBACK);
    assert.equal(simEnvResult.fallbackTriggered, true);
  } finally {
    process.env.SIMULATE_PRIMARY_FAILURE = prevSimEnv;
  }
  console.log("[PASS] 5. Simulated failure works via request flag and env var");

  // 7 & 16. Both models failing -> throws without infinite retry
  let totalCallsOnDoubleFail = 0;
  await assert.rejects(
    async () =>
      executeWithReliability({
        primaryModel: PRIMARY,
        fallbackModel: FALLBACK,
        modelFactory: () => null,
        executeModel: async ({ modelId }) => {
          totalCallsOnDoubleFail += 1;
          throw new Error(`Boom on ${modelId}`);
        },
      }),
    (err: unknown) =>
      err instanceof AppError && err.code === "LLM_ALL_MODELS_FAILED"
  );
  assert.equal(
    totalCallsOnDoubleFail,
    2,
    "Must attempt primary once and fallback once (no infinite retries)"
  );
  console.log("[PASS] 7 & 16. Both models failing throws LLM_ALL_MODELS_FAILED after 2 attempts");

  // 10 & 11. Tool execution timing & failure tracing
  const collector = createTraceCollector();
  const backendTools = createBackendTools({
    traceRecorder: collector.recordTool,
  });

  await backendTools.get_student_progress.execute(
    { studentId: "rohan", subject: "OS" },
    EXEC_OPTS
  );

  await assert.rejects(async () =>
    backendTools.get_student_progress.execute(
      { studentId: "nonexistent" },
      EXEC_OPTS
    )
  );

  const toolsRecorded = collector.getToolsCalled();
  assert.equal(toolsRecorded.length, 2);
  assert.equal(toolsRecorded[0].name, "get_student_progress");
  assert.equal(toolsRecorded[0].ok, true);
  assert.ok(toolsRecorded[0].latencyMs >= 0);
  assert.equal(toolsRecorded[1].ok, false);
  assert.ok(toolsRecorded[1].error);
  console.log("[PASS] 10 & 11. Tool execution timing & failure tracing recorded");

  // 12 & 13. Token usage extraction & cost calculation
  const v7Usage = extractTokenUsage({
    inputTokens: 1000,
    outputTokens: 500,
    totalTokens: 1500,
  });
  assert.equal(v7Usage.available, true);
  assert.equal(v7Usage.prompt, 1000);
  assert.equal(v7Usage.completion, 500);
  assert.equal(v7Usage.total, 1500);

  const paidCost = calculateEstimatedCostUsd("openai/gpt-4o-mini", v7Usage);
  assert.ok(paidCost !== null && paidCost > 0);

  const freeCost = calculateEstimatedCostUsd(
    "meta-llama/llama-3.3-70b-instruct:free",
    v7Usage
  );
  assert.equal(freeCost, 0);

  const missingUsage = extractTokenUsage(undefined);
  assert.equal(missingUsage.available, false);
  assert.equal(missingUsage.prompt, null);
  assert.equal(calculateEstimatedCostUsd("openai/gpt-4o-mini", missingUsage), null);
  console.log("[PASS] 12 & 13. Token usage extraction & estimated cost calculation verified");

  // 14. Trace Zod validation
  const trace = collector.finalize({
    modelUsed: FALLBACK,
    fallbackTriggered: true,
    rawUsage: { inputTokens: 1000, outputTokens: 500, totalTokens: 1500 },
  });
  TurnTraceSchema.parse(trace);
  assert.equal(trace.cacheHit, false);
  assert.equal(trace.isCostEstimate, true);
  assert.equal(trace.fallbackTriggered, true);
  assert.equal(trace.modelUsed, FALLBACK);
  console.log("[PASS] 14. TurnTrace passed TurnTraceSchema validation");

  // 15. Specialist fallback behavior (Uzi with primary failure -> fallback)
  const handoffs: HandoffEvent[] = [];
  const fallbackSpecialistRunner: StructuredLlmRunner = async ({
    modelId,
    schema,
  }) => {
    if (modelId === PRIMARY) {
      throw new Error("Simulated primary specialist failure");
    }
    const rule = SAMPLE_UNIVERSITY_RULES[0];
    return schema.parse({
      university: rule.university,
      coveredInSampleKb: true,
      ruleReferences: [rule.ruleId],
      answer: rule.summary,
    });
  };

  const { consult_uzi } = createSpecialistTools({
    llmRunner: fallbackSpecialistRunner,
    onHandoff: (e) => {
      handoffs.push(e);
    },
    traceRecorder: collector.recordTool,
  });

  const uziFallbackRes = ConsultUziOutputSchema.parse(
    await consult_uzi.execute(
      { question: "MU ATKT limit?", university: "Mumbai University" },
      EXEC_OPTS
    )
  );
  assert.equal(uziFallbackRes.success, true);
  if (uziFallbackRes.success) {
    assert.equal(uziFallbackRes.fallbackTriggered, true);
    assert.equal(uziFallbackRes.modelUsed, FALLBACK);
  }
  assert.ok(handoffs.some((h) => h.specialist === "uzi" && h.status === "completed"));
  assert.ok(collector.getToolsCalled().some((t) => t.name === "consult_uzi" && t.ok));
  console.log("[PASS] 15. Specialist fallback, handoff, and tracing verified");

  await resetState();
  console.log("\nAll 16 Phase 5 reliability & tracing smoke tests passed!");
}

runReliabilitySmokeTests().catch((err) => {
  console.error("Phase 5 smoke test failed:", err);
  process.exit(1);
});
