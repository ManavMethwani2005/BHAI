import { z } from "zod";

// ---------------------------------------------------------------------------
// Trace Zod Schemas
// ---------------------------------------------------------------------------

export const ToolTraceEntrySchema = z.object({
  name: z.string().min(1),
  args: z.record(z.string(), z.unknown()),
  startedAt: z.string().min(1),
  endedAt: z.string().min(1),
  latencyMs: z.number().nonnegative(),
  ok: z.boolean(),
  error: z.string().optional(),
});

export const TokenUsageSchema = z.object({
  prompt: z.number().int().nonnegative().nullable(),
  completion: z.number().int().nonnegative().nullable(),
  total: z.number().int().nonnegative().nullable(),
  available: z.boolean(),
});

export const TurnTraceSchema = z.object({
  toolsCalled: z.array(ToolTraceEntrySchema),
  totalLatencyMs: z.number().nonnegative(),
  tokenUsage: TokenUsageSchema,
  estimatedCostUsd: z.number().nonnegative().nullable(),
  isCostEstimate: z.literal(true),
  fallbackTriggered: z.boolean(),
  modelUsed: z.string().min(1),
  cacheHit: z.boolean(),
});

export type ToolTraceEntry = z.infer<typeof ToolTraceEntrySchema>;
export type TokenUsage = z.infer<typeof TokenUsageSchema>;
export type TurnTrace = z.infer<typeof TurnTraceSchema>;

// ---------------------------------------------------------------------------
// Configurable Model Pricing Table (USD per 1M tokens — Estimates Only)
// ---------------------------------------------------------------------------

export interface ModelPricing {
  promptPer1M: number;
  completionPer1M: number;
  isFree?: boolean;
}

export const MODEL_PRICING_USD_PER_1M: Record<string, ModelPricing> = {
  "openai/gpt-4o-mini": { promptPer1M: 0.15, completionPer1M: 0.6 },
  "openai/gpt-4o": { promptPer1M: 2.5, completionPer1M: 10.0 },
  "google/gemini-2.0-flash-001": { promptPer1M: 0.1, completionPer1M: 0.4 },
  "google/gemini-2.5-flash": { promptPer1M: 0.15, completionPer1M: 0.6 },
  "google/gemini-2.0-flash-exp:free": {
    promptPer1M: 0,
    completionPer1M: 0,
    isFree: true,
  },
  "meta-llama/llama-3.3-70b-instruct:free": {
    promptPer1M: 0,
    completionPer1M: 0,
    isFree: true,
  },
  "anthropic/claude-3.5-haiku": { promptPer1M: 0.8, completionPer1M: 4.0 },
};

export function getModelPricing(
  modelId: string,
  customPricing?: Record<string, ModelPricing>
): ModelPricing | null {
  const table = customPricing
    ? { ...MODEL_PRICING_USD_PER_1M, ...customPricing }
    : MODEL_PRICING_USD_PER_1M;

  if (table[modelId]) {
    return table[modelId];
  }
  if (modelId.endsWith(":free")) {
    return { promptPer1M: 0, completionPer1M: 0, isFree: true };
  }
  return null;
}

export function calculateEstimatedCostUsd(
  modelId: string,
  tokenUsage: TokenUsage,
  customPricing?: Record<string, ModelPricing>
): number | null {
  if (
    !tokenUsage.available ||
    tokenUsage.prompt === null ||
    tokenUsage.completion === null
  ) {
    return null;
  }

  const pricing = getModelPricing(modelId, customPricing);
  if (!pricing) {
    return null;
  }
  if (pricing.isFree) {
    return 0;
  }

  const promptCost = (tokenUsage.prompt / 1_000_000) * pricing.promptPer1M;
  const completionCost =
    (tokenUsage.completion / 1_000_000) * pricing.completionPer1M;
  return Number((promptCost + completionCost).toFixed(8));
}

// ---------------------------------------------------------------------------
// Token Usage Extraction (AI SDK v7 + OpenAI-compatible metadata)
// ---------------------------------------------------------------------------

function readNumericTokenField(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.round(value);
  }
  if (
    value &&
    typeof value === "object" &&
    "total" in value &&
    typeof (value as { total: unknown }).total === "number" &&
    Number.isFinite((value as { total: number }).total)
  ) {
    return Math.round((value as { total: number }).total);
  }
  return null;
}

export function extractTokenUsage(rawUsage: unknown): TokenUsage {
  if (!rawUsage || typeof rawUsage !== "object") {
    return { prompt: null, completion: null, total: null, available: false };
  }

  const u = rawUsage as Record<string, unknown>;
  const prompt =
    readNumericTokenField(u.inputTokens) ??
    readNumericTokenField(u.promptTokens) ??
    readNumericTokenField(u.prompt_tokens);

  const completion =
    readNumericTokenField(u.outputTokens) ??
    readNumericTokenField(u.completionTokens) ??
    readNumericTokenField(u.completion_tokens);

  const explicitTotal =
    readNumericTokenField(u.totalTokens) ??
    readNumericTokenField(u.total_tokens);

  if (prompt === null && completion === null && explicitTotal === null) {
    return { prompt: null, completion: null, total: null, available: false };
  }

  const resolvedPrompt = prompt ?? 0;
  const resolvedCompletion = completion ?? 0;
  const resolvedTotal = explicitTotal ?? resolvedPrompt + resolvedCompletion;

  return {
    prompt: resolvedPrompt,
    completion: resolvedCompletion,
    total: resolvedTotal,
    available: true,
  };
}

// ---------------------------------------------------------------------------
// Per-Turn Trace Collector
// ---------------------------------------------------------------------------

export type ToolTraceRecorder = (entry: ToolTraceEntry) => void;

export interface TraceCollector {
  recordTool: ToolTraceRecorder;
  getToolsCalled: () => ToolTraceEntry[];
  finalize: (params: {
    modelUsed: string;
    fallbackTriggered: boolean;
    rawUsage?: unknown;
    cacheHit?: boolean;
    customPricing?: Record<string, ModelPricing>;
  }) => TurnTrace;
}

export function createTraceCollector(): TraceCollector {
  const turnStartMs = performance.now();
  const toolsCalled: ToolTraceEntry[] = [];

  return {
    recordTool(entry: ToolTraceEntry) {
      toolsCalled.push(ToolTraceEntrySchema.parse(entry));
    },
    getToolsCalled() {
      return [...toolsCalled];
    },
    finalize({
      modelUsed,
      fallbackTriggered,
      rawUsage,
      cacheHit = false,
      customPricing,
    }) {
      const totalLatencyMs = Math.max(
        0,
        Math.round(performance.now() - turnStartMs)
      );
      const tokenUsage = extractTokenUsage(rawUsage);
      const estimatedCostUsd = calculateEstimatedCostUsd(
        modelUsed,
        tokenUsage,
        customPricing
      );

      return TurnTraceSchema.parse({
        toolsCalled,
        totalLatencyMs,
        tokenUsage,
        estimatedCostUsd,
        isCostEstimate: true,
        fallbackTriggered,
        modelUsed,
        cacheHit,
      });
    },
  };
}

export async function traceToolExecution<T>(
  name: string,
  args: unknown,
  recorder: ToolTraceRecorder | undefined,
  fn: () => Promise<T>
): Promise<T> {
  const startedAt = new Date().toISOString();
  const startMs = performance.now();
  const normalizedArgs =
    args && typeof args === "object" && !Array.isArray(args)
      ? (args as Record<string, unknown>)
      : { value: args };

  try {
    const result = await fn();
    if (recorder) {
      recorder({
        name,
        args: normalizedArgs,
        startedAt,
        endedAt: new Date().toISOString(),
        latencyMs: Math.max(0, Math.round(performance.now() - startMs)),
        ok: true,
      });
    }
    return result;
  } catch (error) {
    if (recorder) {
      recorder({
        name,
        args: normalizedArgs,
        startedAt,
        endedAt: new Date().toISOString(),
        latencyMs: Math.max(0, Math.round(performance.now() - startMs)),
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    throw error;
  }
}
