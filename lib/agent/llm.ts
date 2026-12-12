import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { AppError, toErrorMessage } from "@/lib/utils/errors";

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
const DEFAULT_PRIMARY_MODEL = "openai/gpt-4o-mini";
const DEFAULT_FALLBACK_MODEL = "google/gemini-2.0-flash-001";
export const DEFAULT_LLM_TIMEOUT_MS = 20_000;

export interface LlmConfig {
  primaryModel: string;
  fallbackModel: string;
  simulatePrimaryFailure: boolean;
}

export function getLlmConfig(): LlmConfig {
  return {
    primaryModel: process.env.PRIMARY_MODEL?.trim() || DEFAULT_PRIMARY_MODEL,
    fallbackModel: process.env.FALLBACK_MODEL?.trim() || DEFAULT_FALLBACK_MODEL,
    simulatePrimaryFailure: process.env.SIMULATE_PRIMARY_FAILURE === "true",
  };
}

export function getOpenRouterProvider() {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();

  if (!apiKey) {
    throw new AppError("OPENROUTER_API_KEY is not configured on the server.", {
      statusCode: 500,
      code: "MISSING_OPENROUTER_API_KEY",
    });
  }

  return createOpenAICompatible({
    name: "openrouter",
    baseURL: OPENROUTER_BASE_URL,
    apiKey,
    headers: {
      "HTTP-Referer": "http://localhost:3000",
      "X-Title": "Bhai - The Agentic Study Orchestrator",
    },
  });
}

export function getLanguageModel(modelId?: string) {
  const config = getLlmConfig();
  const provider = getOpenRouterProvider();
  return provider.chatModel(modelId ?? config.primaryModel);
}

export interface ModelExecutionChain {
  primaryModelId: string;
  fallbackModelId: string;
  shouldSimulateFailure: boolean;
  timeoutMs: number;
}

export function resolveModelExecutionChain(options?: {
  primaryModel?: string;
  fallbackModel?: string;
  simulateFailure?: boolean;
  timeoutMs?: number;
}): ModelExecutionChain {
  const config = getLlmConfig();
  return {
    primaryModelId: options?.primaryModel?.trim() || config.primaryModel,
    fallbackModelId: options?.fallbackModel?.trim() || config.fallbackModel,
    shouldSimulateFailure:
      options?.simulateFailure === true || config.simulatePrimaryFailure,
    timeoutMs: options?.timeoutMs ?? DEFAULT_LLM_TIMEOUT_MS,
  };
}

export interface ReliableModelCallContext {
  modelId: string;
  model: ReturnType<typeof getLanguageModel> | null;
  abortSignal: AbortSignal;
}

export interface ReliableLlmOptions<TResult> {
  executeModel: (ctx: ReliableModelCallContext) => Promise<TResult>;
  isUsableResponse?: (result: TResult) => boolean;
  timeoutMs?: number;
  simulateFailure?: boolean;
  primaryModel?: string;
  fallbackModel?: string;
  externalAbortSignal?: AbortSignal;
  modelFactory?: (
    modelId: string
  ) => ReturnType<typeof getLanguageModel> | null;
}

export interface ReliableLlmResult<TResult> {
  result: TResult;
  modelUsed: string;
  fallbackTriggered: boolean;
  primaryError?: string;
  attempts: number;
}

async function runWithAbortTimeout<T>(
  timeoutMs: number,
  externalSignal: AbortSignal | undefined,
  fn: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new Error("Request aborted"));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(
      new AppError(`LLM request timed out after ${timeoutMs}ms`, {
        statusCode: 504,
        code: "LLM_TIMEOUT",
      })
    );
  }, timeoutMs);

  try {
    const abortPromise = new Promise<never>((_, reject) => {
      controller.signal.addEventListener(
        "abort",
        () => {
          const reason = controller.signal.reason;
          if (reason instanceof Error) {
            reject(reason);
          } else {
            reject(
              new AppError(
                timedOut
                  ? `LLM request timed out after ${timeoutMs}ms`
                  : "LLM request aborted",
                {
                  statusCode: timedOut ? 504 : 499,
                  code: timedOut ? "LLM_TIMEOUT" : "LLM_ABORTED",
                }
              )
            );
          }
        },
        { once: true }
      );
    });

    return await Promise.race([fn(controller.signal), abortPromise]);
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

export async function executeWithReliability<TResult>(
  options: ReliableLlmOptions<TResult>
): Promise<ReliableLlmResult<TResult>> {
  const config = getLlmConfig();
  const primaryModelId = options.primaryModel?.trim() || config.primaryModel;
  const fallbackModelId =
    options.fallbackModel?.trim() || config.fallbackModel;
  const timeoutMs = options.timeoutMs ?? DEFAULT_LLM_TIMEOUT_MS;
  const shouldSimulateFailure =
    options.simulateFailure === true || config.simulatePrimaryFailure;
  const createModel = options.modelFactory ?? getLanguageModel;

  let attempts = 0;
  let primaryErrorMessage: string | undefined;

  // Attempt 1: Primary model (unless simulated failure is active)
  try {
    if (shouldSimulateFailure) {
      throw new AppError("Simulated primary model failure.", {
        statusCode: 503,
        code: "SIMULATED_PRIMARY_FAILURE",
      });
    }

    attempts += 1;
    const primaryResult = await runWithAbortTimeout(
      timeoutMs,
      options.externalAbortSignal,
      async (abortSignal) => {
        const model = createModel(primaryModelId);
        return options.executeModel({
          modelId: primaryModelId,
          model,
          abortSignal,
        });
      }
    );

    if (options.isUsableResponse && !options.isUsableResponse(primaryResult)) {
      throw new AppError(
        `Primary model "${primaryModelId}" returned an unusable response.`,
        {
          statusCode: 502,
          code: "UNUSABLE_LLM_RESPONSE",
        }
      );
    }

    return {
      result: primaryResult,
      modelUsed: primaryModelId,
      fallbackTriggered: false,
      attempts,
    };
  } catch (primaryError) {
    primaryErrorMessage = toErrorMessage(primaryError);

    if (options.externalAbortSignal?.aborted) {
      throw primaryError;
    }
  }

  // Attempt 2: Fallback model (exactly once, no infinite retries)
  if (!fallbackModelId) {
    throw new AppError(
      `Primary model "${primaryModelId}" failed and no fallback model is configured: ${primaryErrorMessage}`,
      {
        statusCode: 502,
        code: "LLM_PRIMARY_FAILED_NO_FALLBACK",
      }
    );
  }

  try {
    attempts += 1;
    const fallbackResult = await runWithAbortTimeout(
      timeoutMs,
      options.externalAbortSignal,
      async (abortSignal) => {
        const model = createModel(fallbackModelId);
        return options.executeModel({
          modelId: fallbackModelId,
          model,
          abortSignal,
        });
      }
    );

    if (options.isUsableResponse && !options.isUsableResponse(fallbackResult)) {
      throw new AppError(
        `Fallback model "${fallbackModelId}" returned an unusable response.`,
        {
          statusCode: 502,
          code: "UNUSABLE_LLM_RESPONSE",
        }
      );
    }

    return {
      result: fallbackResult,
      modelUsed: fallbackModelId,
      fallbackTriggered: true,
      primaryError: primaryErrorMessage,
      attempts,
    };
  } catch (fallbackError) {
    throw new AppError(
      `Both primary ("${primaryModelId}") and fallback ("${fallbackModelId}") models failed.`,
      {
        statusCode: 502,
        code: "LLM_ALL_MODELS_FAILED",
        details: {
          primaryModel: primaryModelId,
          fallbackModel: fallbackModelId,
          primaryError: primaryErrorMessage,
          fallbackError: toErrorMessage(fallbackError),
        },
        cause: fallbackError,
      }
    );
  }
}
