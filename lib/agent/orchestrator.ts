import {
  createUIMessageStream,
  createUIMessageStreamResponse,
  type LanguageModel,
  type ModelMessage,
  stepCountIs,
  streamText,
} from "ai";
import { z } from "zod";
import { appendChatMessage, getStudentById } from "./db";
import {
  getLanguageModel,
  getOpenRouterProvider,
  resolveModelExecutionChain,
} from "./llm";
import {
  createSpecialistTools,
  type HandoffEvent,
  type StructuredLlmRunner,
} from "./specialists";
import {
  createBackendTools,
  MutateOrRecommendOutputSchema,
} from "./tools";
import {
  createTraceCollector,
  type TurnTrace,
} from "./trace";
import type { Student } from "./types";
import { AppError, toErrorMessage } from "@/lib/utils/errors";

export const MAX_AGENT_STEPS = 5;

// ---------------------------------------------------------------------------
// Request & Action Card Schemas
// ---------------------------------------------------------------------------

const UIMessagePartInputSchema = z.object({
  type: z.string(),
  text: z.string().optional(),
});

export const ChatHistoryMessageSchema = z.object({
  id: z.string().optional(),
  role: z.enum(["user", "assistant", "system"]),
  content: z.string().optional(),
  parts: z.array(UIMessagePartInputSchema).optional(),
});

export const ChatRequestSchema = z
  .object({
    studentId: z.string().trim().min(1, "studentId is required"),
    message: z.string().trim().optional(),
    messages: z.array(ChatHistoryMessageSchema).optional(),
    userMessageId: z.string().trim().min(1).optional(),
    assistantMessageId: z.string().trim().min(1).optional(),
    simulateFailure: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    const hasExplicitMessage = Boolean(data.message && data.message.trim().length > 0);
    const hasUserHistoryMessage = Boolean(
      data.messages?.some(
        (m) => m.role === "user" && extractMessageText(m).trim().length > 0
      )
    );

    if (!hasExplicitMessage && !hasUserHistoryMessage) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "A non-empty user message is required.",
        path: ["message"],
      });
    }
  });

export type ChatRequestInput = z.infer<typeof ChatRequestSchema>;

export const ActionCardCategorySchema = z.enum([
  "persisted",
  "recommended",
  "existing_artifact",
]);

export const ValidatedActionCardSchema = z.object({
  type: z.enum([
    "SCHEDULE_REVISION",
    "OPEN_PLUTO_NOTE",
    "OPEN_KABIR_PACK",
    "START_QUIZ",
    "ASK_UZI_RULE",
  ]),
  title: z.string().min(1),
  description: z.string().min(1),
  status: ActionCardCategorySchema,
  payload: z.record(z.string(), z.unknown()),
});

export type ValidatedActionCard = z.infer<typeof ValidatedActionCardSchema>;

// ---------------------------------------------------------------------------
// Message Normalization & System Prompt
// ---------------------------------------------------------------------------

function extractMessageText(
  msg: z.infer<typeof ChatHistoryMessageSchema>
): string {
  if (typeof msg.content === "string" && msg.content.trim().length > 0) {
    return msg.content.trim();
  }
  if (Array.isArray(msg.parts)) {
    return msg.parts
      .filter((p) => p.type === "text" && typeof p.text === "string")
      .map((p) => p.text!.trim())
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

export function buildConversationMessages(
  input: ChatRequestInput
): ModelMessage[] {
  const history: ModelMessage[] = [];

  if (input.messages) {
    for (const msg of input.messages) {
      const text = extractMessageText(msg);
      if (!text) continue;
      history.push({ role: msg.role, content: text });
    }
  }

  const trimmedMessage = input.message?.trim();
  if (trimmedMessage) {
    const last = history[history.length - 1];
    if (!(last && last.role === "user" && last.content === trimmedMessage)) {
      history.push({ role: "user", content: trimmedMessage });
    }
  }

  return history;
}

export function buildBhaiSystemPrompt(student: Student): string {
  const subjectList = student.subjects
    .map((s) => `${s.subjectName} (id: ${s.subjectId}, code: ${s.subjectCode}${s.isAtkt ? ", ATKT" : ""})`)
    .join("; ");

  return `You are Bhai — The Agentic Study Orchestrator for Brainheaters.
You are assisting ${student.name} (studentId: "${student.studentId}", Semester ${student.semester}, ${student.branch}, ${student.university}, Status: ${student.status}).
ATKT Subjects: ${student.atktSubjects.length > 0 ? student.atktSubjects.join(", ") : "None"}.
Enrolled Subjects: ${subjectList}.

TOOL & SPECIALIST ORCHESTRATION RULES:
1. Always call relevant backend tools before stating any student-specific progress, scores, weak topics, study plan tasks, exam dates, or saved artifacts:
   - get_student_progress: material completion, reading hours, study streak.
   - get_weak_topics: module quiz/lab scores and ranked weak modules (< 50%).
   - get_agent_artifacts: existing Pluto notes, Kabir packs, and Lilic doubts.
   - get_study_plan: tasks (today, 3days, week), overdue tasks, and exam schedule.
   - mutate_study_plan_or_recommend_action: persist SCHEDULE_REVISION tasks or generate OPEN_PLUTO_NOTE, OPEN_KABIR_PACK, START_QUIZ, or ASK_UZI_RULE action cards.
2. Delegate to specialist agents when appropriate:
   - consult_lilic: deep concept explanations and academic doubts.
   - consult_kabir: generating new QBanks, IMPs, PYQ-style practice packs, or VIVA IMPs.
   - consult_uzi: university & ATKT rule questions (sample MU/GTU rules only).
3. GROUNDING & HONESTY:
   - Never invent marks, progress percentages, weak topics, exam dates, saved artifacts, or study tasks.
   - If a tool returns empty data or no coverage, state that clearly.
   - Clearly distinguish existing saved artifacts from newly generated content.
   - Clearly state that Uzi's rules are SAMPLE / DEMONSTRATION DATA, not verified official university policy.
   - Never claim a study task was saved unless mutate_study_plan_or_recommend_action (SCHEDULE_REVISION) succeeded with persisted: true.
   - Do not call tools unnecessarily or repeatedly. Keep responses student-friendly, structured, and actionable.`;
}

// ---------------------------------------------------------------------------
// Action Card Extraction
// ---------------------------------------------------------------------------

function normalizeActionCard(
  rawResult: unknown
): ValidatedActionCard | null {
  const parsed = MutateOrRecommendOutputSchema.safeParse(rawResult);
  if (!parsed.success) return null;

  const { persisted, actionCard } = parsed.data;
  const type = actionCard.type as ValidatedActionCard["type"];

  let status: ValidatedActionCard["status"] = "recommended";
  let description = "Recommended next study action.";

  if (type === "SCHEDULE_REVISION" && persisted) {
    status = "persisted";
    description = "Saved to your study plan in state.json.";
  } else if (type === "OPEN_PLUTO_NOTE" || type === "OPEN_KABIR_PACK") {
    status = "existing_artifact";
    description = "Open your existing saved study artifact.";
  } else if (type === "START_QUIZ") {
    status = "recommended";
    description = "Recommended practice quiz based on your weak modules.";
  } else if (type === "ASK_UZI_RULE") {
    status = "recommended";
    description = "Consult Uzi on sample university & ATKT rules.";
  }

  return ValidatedActionCardSchema.parse({
    type,
    title: actionCard.label,
    description,
    status,
    payload: actionCard.payload,
  });
}

// ---------------------------------------------------------------------------
// Stream Timeout & Cancellation Helper
// ---------------------------------------------------------------------------

function createAttemptAbortController(
  timeoutMs: number,
  externalSignal?: AbortSignal
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  const armTimer = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort(
        new AppError(`Streaming timed out after ${timeoutMs}ms`, {
          statusCode: 504,
          code: "STREAM_TIMEOUT",
        })
      );
    }, timeoutMs);
  };

  const onExternalAbort = () => {
    controller.abort(
      externalSignal?.reason ??
        new AppError("Client aborted the request.", {
          statusCode: 499,
          code: "CLIENT_ABORTED",
        })
    );
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  armTimer();

  const abortPromise = new Promise<never>((_, reject) => {
    if (controller.signal.aborted) {
      reject(controller.signal.reason);
      return;
    }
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
                ? `Streaming timed out after ${timeoutMs}ms`
                : "Stream aborted",
              {
                statusCode: timedOut ? 504 : 499,
                code: timedOut ? "STREAM_TIMEOUT" : "STREAM_ABORTED",
              }
            )
          );
        }
      },
      { once: true }
    );
  });

  // Prevent unhandled rejection if abort fires when not currently awaited
  abortPromise.catch(() => undefined);

  return {
    signal: controller.signal,
    resetTimeout: armTimer,
    abortPromise,
    cleanup: () => {
      if (timer) clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener("abort", onExternalAbort);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Orchestrator Execution
// ---------------------------------------------------------------------------

export interface OrchestratorOptions {
  modelFactory?: (modelId: string) => LanguageModel;
  specialistLlmRunner?: StructuredLlmRunner;
  timeoutMs?: number;
  maxSteps?: number;
  abortSignal?: AbortSignal;
  persistHistory?: boolean;
}

export interface OrchestratorRunResult {
  response: Response;
  getTrace: () => TurnTrace | null;
  getHandoffs: () => HandoffEvent[];
  getActionCards: () => ValidatedActionCard[];
}

export async function runBhaiOrchestrator(
  rawInput: unknown,
  options?: OrchestratorOptions
): Promise<OrchestratorRunResult> {
  const parsed = ChatRequestSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError("Invalid chat request payload.", {
      statusCode: 400,
      code: "INVALID_CHAT_REQUEST",
      details: parsed.error.flatten(),
    });
  }

  const input = parsed.data;
  const student = await getStudentById(input.studentId);
  const messages = buildConversationMessages(input);
  const systemPrompt = buildBhaiSystemPrompt(student);
  const chain = resolveModelExecutionChain({
    simulateFailure: input.simulateFailure,
    timeoutMs: options?.timeoutMs,
  });

  const traceCollector = createTraceCollector();
  const handoffs: HandoffEvent[] = [];
  const actionCards: ValidatedActionCard[] = [];
  let finalTrace: TurnTrace | null = null;

  const createModel = options?.modelFactory ?? getLanguageModel;
  const maxSteps = options?.maxSteps ?? MAX_AGENT_STEPS;

  // Validate server-side API key before starting the HTTP stream
  if (!options?.modelFactory) {
    getOpenRouterProvider();
  }

  const shouldPersistHistory = options?.persistHistory !== false;
  const userMessageId =
    input.userMessageId ??
    `user-${student.studentId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const assistantMessageId =
    input.assistantMessageId ??
    `assistant-${student.studentId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  const latestUserText =
    input.message?.trim() ||
    [...messages]
      .reverse()
      .find((m) => m.role === "user")
      ?.content?.toString() ||
    "";

  if (shouldPersistHistory && latestUserText) {
    await appendChatMessage(student.studentId, {
      id: userMessageId,
      role: "user",
      content: latestUserText,
    });
  }

  const stream = createUIMessageStream({
    execute: async ({ writer }) => {
      let modelUsed = chain.primaryModelId;
      let fallbackTriggered = false;
      let rawUsage: unknown = undefined;
      let primaryUnsafeToRestart = false;
      let currentAttemptIsPrimary = true;
      let assistantText = "";
      let streamError: string | undefined;

      const recordToolWithSideEffectGuard = (
        entry: Parameters<typeof traceCollector.recordTool>[0]
      ) => {
        if (currentAttemptIsPrimary) {
          primaryUnsafeToRestart = true;
        }
        traceCollector.recordTool(entry);
      };

      const backendTools = createBackendTools({
        traceRecorder: recordToolWithSideEffectGuard,
      });

      const specialistTools = createSpecialistTools({
        traceRecorder: recordToolWithSideEffectGuard,
        llmRunner: options?.specialistLlmRunner,
        simulateFailure: input.simulateFailure,
        timeoutMs: chain.timeoutMs,
        onHandoff: (event) => {
          if (currentAttemptIsPrimary) {
            primaryUnsafeToRestart = true;
          }
          handoffs.push(event);
          writer.write({
            type: "data-handoff",
            data: event,
          });
        },
      });

      const allTools = {
        ...backendTools,
        ...specialistTools,
      };

      const runStreamAttempt = async (modelId: string, isPrimary: boolean) => {
        currentAttemptIsPrimary = isPrimary;
        const attemptAbort = createAttemptAbortController(
          chain.timeoutMs,
          options?.abortSignal
        );

        try {
          if (options?.abortSignal?.aborted) {
            throw new AppError("Client aborted the request.", {
              statusCode: 499,
              code: "CLIENT_ABORTED",
            });
          }

          const model = createModel(modelId);
          const result = streamText({
            model,
            system: systemPrompt,
            messages,
            tools: allTools,
            stopWhen: stepCountIs(maxSteps),
            abortSignal: attemptAbort.signal,
            onStepFinish: ({ toolResults }) => {
              for (const toolResult of toolResults) {
                if (
                  toolResult.toolName ===
                  "mutate_study_plan_or_recommend_action"
                ) {
                  const card = normalizeActionCard(toolResult.output);
                  if (card) {
                    actionCards.push(card);
                  }
                }
              }
            },
          });

          let emittedInAttempt = false;
          const uiStream = result.toUIMessageStream();
          const iterator = uiStream[Symbol.asyncIterator]();

          try {
            while (true) {
              attemptAbort.resetTimeout();
              const next = await Promise.race([
                iterator.next(),
                attemptAbort.abortPromise,
              ]);
              if (next.done) break;

              const chunk = next.value;
              if (chunk.type === "text-delta") {
                assistantText += chunk.delta;
              }
              if (
                chunk.type === "text-delta" ||
                chunk.type === "tool-input-start" ||
                chunk.type === "tool-input-available" ||
                chunk.type === "tool-output-available"
              ) {
                emittedInAttempt = true;
                if (isPrimary) {
                  primaryUnsafeToRestart = true;
                }
              }

              if (chunk.type === "error") {
                if (!emittedInAttempt && !(isPrimary && primaryUnsafeToRestart)) {
                  throw new AppError(
                    chunk.errorText || "Streaming model error",
                    {
                      statusCode: 502,
                      code: "STREAM_MODEL_ERROR",
                    }
                  );
                }
                streamError = chunk.errorText || "Streaming model error";
                writer.write(chunk);
                break;
              }

              writer.write(chunk);
            }
          } finally {
            await iterator.return?.().catch(() => undefined);
          }

          const usage = await Promise.race([
            result.totalUsage,
            attemptAbort.abortPromise,
          ]);

          return { usage };
        } finally {
          attemptAbort.cleanup();
        }
      };

      try {
        if (chain.shouldSimulateFailure) {
          throw new AppError("Simulated primary model failure.", {
            statusCode: 503,
            code: "SIMULATED_PRIMARY_FAILURE",
          });
        }

        const primaryRes = await runStreamAttempt(chain.primaryModelId, true);
        rawUsage = primaryRes.usage;
      } catch (primaryError) {
        const clientAborted = Boolean(options?.abortSignal?.aborted);

        if (
          clientAborted ||
          primaryUnsafeToRestart ||
          !chain.fallbackModelId
        ) {
          streamError = clientAborted
            ? "Request cancelled by client."
            : `Stream interrupted: ${toErrorMessage(primaryError)}`;
          writer.write({
            type: "error",
            errorText: streamError,
          });
        } else {
          fallbackTriggered = true;
          modelUsed = chain.fallbackModelId;

          try {
            const fallbackRes = await runStreamAttempt(
              chain.fallbackModelId,
              false
            );
            rawUsage = fallbackRes.usage;
          } catch (fallbackError) {
            streamError = `Unable to generate response: ${toErrorMessage(fallbackError)}`;
            writer.write({
              type: "error",
              errorText: streamError,
            });
          }
        }
      }

      if (actionCards.length > 0) {
        writer.write({
          type: "data-action-cards",
          data: actionCards,
        });
      }

      finalTrace = traceCollector.finalize({
        modelUsed,
        fallbackTriggered,
        rawUsage,
        cacheHit: false,
      });

      writer.write({
        type: "data-trace",
        data: finalTrace,
      });

      if (shouldPersistHistory) {
        const toolActivities = finalTrace.toolsCalled.map((t, idx) => ({
          id: `tc-${idx}-${t.name}`,
          toolName: t.name,
          label: t.name,
          status: (t.ok ? "completed" : "failed") as "completed" | "failed",
          ...(t.error ? { error: t.error } : {}),
        }));

        await appendChatMessage(student.studentId, {
          id: assistantMessageId,
          role: "assistant",
          content: assistantText,
          ...(toolActivities.length > 0 ? { toolActivities } : {}),
          ...(handoffs.length > 0 ? { handoffs } : {}),
          ...(actionCards.length > 0 ? { actionCards } : {}),
          trace: finalTrace as unknown as Record<string, unknown>,
          ...(streamError ? { error: streamError } : {}),
        }).catch(() => undefined);
      }
    },
    onError: (error) => toErrorMessage(error),
  });

  const response = createUIMessageStreamResponse({ stream });

  return {
    response,
    getTrace: () => finalTrace,
    getHandoffs: () => [...handoffs],
    getActionCards: () => [...actionCards],
  };
}
