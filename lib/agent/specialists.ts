import { generateText, Output, tool } from "ai";
import { z } from "zod";
import { getDatabase, getStudentById, updateDatabase } from "./db";
import { executeWithReliability } from "./llm";
import { KabirArtifactSchema } from "./schemas";
import { traceToolExecution, type ToolTraceRecorder } from "./trace";
import type { KabirArtifact, KabirPackType, Student, Subject } from "./types";
import { AppError, toErrorMessage } from "@/lib/utils/errors";

// ---------------------------------------------------------------------------
// Handoff Event Types & Helpers
// ---------------------------------------------------------------------------

export type SpecialistName = "uzi" | "kabir" | "lilic";

export interface HandoffEvent {
  id: string;
  specialist: SpecialistName;
  reason: string;
  message: string;
  timestamp: string;
  status: "started" | "completed" | "failed";
}

export type HandoffCallback = (event: HandoffEvent) => void | Promise<void>;

async function emitHandoff(
  callback: HandoffCallback | undefined,
  event: Omit<HandoffEvent, "id" | "timestamp">
): Promise<void> {
  if (!callback) return;
  await callback({
    ...event,
    id: `handoff-${event.specialist}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
  });
}

// ---------------------------------------------------------------------------
// Shared Subject Resolution & LLM Runner
// ---------------------------------------------------------------------------

const SUBJECT_ALIASES: Record<string, string> = {
  os: "Operating Systems",
  dbms: "Database Management Systems",
  cn: "Computer Networks",
  spcc: "System Programming & Compiler Construction",
  se: "Software Engineering",
  ml: "Machine Learning",
  nlp: "Natural Language Processing",
  dc: "Distributed Computing",
  dl: "Deep Learning",
};

function resolveStudentSubject(student: Student, subjectQuery: string): Subject {
  const normalized = subjectQuery.trim().toLowerCase();
  const aliasedName = SUBJECT_ALIASES[normalized]?.toLowerCase();

  const match = student.subjects.find((sub) => {
    if (sub.subjectId.toLowerCase() === normalized) return true;
    if (sub.subjectCode.toLowerCase() === normalized) return true;
    if (sub.subjectName.toLowerCase() === normalized) return true;
    if (aliasedName && sub.subjectName.toLowerCase() === aliasedName) {
      return true;
    }
    return false;
  });

  if (!match) {
    const available = student.subjects
      .map((s) => `${s.subjectName} (${s.subjectId})`)
      .join(", ");
    throw new AppError(
      `Unknown subject "${subjectQuery}" for student "${student.studentId}". Available: ${available}.`,
      { statusCode: 404, code: "SUBJECT_NOT_FOUND" }
    );
  }

  return match;
}

export interface StructuredLlmRequest<TSchema extends z.ZodTypeAny> {
  specialist: SpecialistName;
  system: string;
  prompt: string;
  schema: TSchema;
  timeoutMs?: number;
  modelId?: string;
}

export type StructuredLlmRunner = <TSchema extends z.ZodTypeAny>(
  request: StructuredLlmRequest<TSchema>
) => Promise<z.infer<TSchema>>;

export interface SpecialistRunOptions {
  onHandoff?: HandoffCallback;
  llmRunner?: StructuredLlmRunner;
  timeoutMs?: number;
  simulateFailure?: boolean;
  traceRecorder?: ToolTraceRecorder;
}

async function executeSpecialistLlm<TSchema extends z.ZodTypeAny>(params: {
  specialist: SpecialistName;
  system: string;
  prompt: string;
  schema: TSchema;
  options?: SpecialistRunOptions;
}): Promise<{
  data: z.infer<TSchema>;
  modelUsed: string;
  fallbackTriggered: boolean;
}> {
  const { specialist, system, prompt, schema, options } = params;
  const customRunner = options?.llmRunner;

  const reliable = await executeWithReliability({
    timeoutMs: options?.timeoutMs,
    simulateFailure: options?.simulateFailure,
    modelFactory: customRunner ? () => null : undefined,
    executeModel: async ({ modelId, model, abortSignal }) => {
      if (customRunner) {
        return customRunner({
          specialist,
          system,
          prompt,
          schema,
          timeoutMs: options?.timeoutMs,
          modelId,
        });
      }

      if (!model) {
        throw new AppError("Language model instance was not created.", {
          statusCode: 500,
          code: "MODEL_INIT_ERROR",
        });
      }

      const result = await generateText({
        model,
        system,
        prompt,
        output: Output.object({ schema }),
        abortSignal,
      });
      return schema.parse(result.output);
    },
    isUsableResponse: (output) => output !== null && output !== undefined,
  });

  return {
    data: reliable.result,
    modelUsed: reliable.modelUsed,
    fallbackTriggered: reliable.fallbackTriggered,
  };
}

const SpecialistErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
});

// ---------------------------------------------------------------------------
// 1. UZI – UNIVERSITY RULE SPECIALIST (SAMPLE KNOWLEDGE BASE)
// ---------------------------------------------------------------------------

export interface SampleUniversityRule {
  ruleId: string;
  university: "Mumbai University" | "Gujarat Technological University";
  topic: string;
  summary: string;
}

export const SAMPLE_UNIVERSITY_RULES: readonly SampleUniversityRule[] = [
  {
    ruleId: "MU-ATKT-01",
    university: "Mumbai University",
    topic: "ATKT Limits",
    summary:
      "SAMPLE RULE: A student may carry a maximum of 2 ATKT (backlog) heads in a semester to remain eligible for progression to the next academic year.",
  },
  {
    ruleId: "MU-PASS-01",
    university: "Mumbai University",
    topic: "Passing Criteria",
    summary:
      "SAMPLE RULE: Minimum 40% marks required separately in End-Semester Theory (e.g., 32/80) and Internal Assessment (e.g., 8/20), plus separate passing in Term Work / Practical / Oral.",
  },
  {
    ruleId: "MU-GRACE-01",
    university: "Mumbai University",
    topic: "Grace Marks",
    summary:
      "SAMPLE RULE: Up to 1% of total aggregate marks (maximum 10 marks across all subjects, capped at 3 marks in any single subject) may be awarded for borderline passing.",
  },
  {
    ruleId: "MU-CF-01",
    university: "Mumbai University",
    topic: "Carry-Forward Eligibility",
    summary:
      "SAMPLE RULE: Semester 5 students with up to 2 ATKTs can carry forward into Semester 6 provided all Semester 1–4 subjects are cleared.",
  },
  {
    ruleId: "GTU-ATKT-01",
    university: "Gujarat Technological University",
    topic: "ATKT Limits",
    summary:
      "SAMPLE RULE: Students may progress with up to 4 active backlogs across preceding semesters before detention rules apply.",
  },
  {
    ruleId: "GTU-PASS-01",
    university: "Gujarat Technological University",
    topic: "Passing Criteria",
    summary:
      "SAMPLE RULE: Minimum 23/70 in End-Semester External Exam and minimum 12/30 in Internal/Mid-Semester evaluation, with a combined minimum of 40/100 (DD grade or higher).",
  },
  {
    ruleId: "GTU-GRACE-01",
    university: "Gujarat Technological University",
    topic: "Grace Marks",
    summary:
      "SAMPLE RULE: Up to 5 grace marks total in a semester may be granted to clear a single borderline subject.",
  },
  {
    ruleId: "GTU-CF-01",
    university: "Gujarat Technological University",
    topic: "Carry-Forward Eligibility",
    summary:
      "SAMPLE RULE: Progression to the next semester is permitted if total active backlogs do not exceed 4 and no detention criteria are triggered.",
  },
] as const;

export const ConsultUziInputSchema = z.object({
  question: z.string().min(3, "Question must be at least 3 characters"),
  university: z.string().min(1).optional(),
});

const UziLlmOutputSchema = z.object({
  university: z.string(),
  coveredInSampleKb: z.boolean(),
  ruleReferences: z.array(z.string()),
  answer: z.string(),
});

export const ConsultUziOutputSchema = z.discriminatedUnion("success", [
  z.object({
    specialist: z.literal("uzi"),
    reason: z.string(),
    success: z.literal(true),
    modelUsed: z.string(),
    fallbackTriggered: z.boolean(),
    isSampleData: z.literal(true),
    disclaimer: z.string(),
    university: z.string(),
    coveredInSampleKb: z.boolean(),
    ruleReferences: z.array(z.string()),
    answer: z.string(),
  }),
  z.object({
    specialist: z.literal("uzi"),
    reason: z.string(),
    success: z.literal(false),
    error: SpecialistErrorSchema,
  }),
]);

export type ConsultUziInput = z.infer<typeof ConsultUziInputSchema>;
export type ConsultUziOutput = z.infer<typeof ConsultUziOutputSchema>;

const UZI_SYSTEM_PROMPT = `You are Uzi, a university & ATKT rules specialist.
CRITICAL CONSTRAINTS:
1. You must answer ONLY using the provided SAMPLE / DEMONSTRATION KNOWLEDGE BASE below.
2. Never invent, extrapolate, or guess university regulations not explicitly present in the sample knowledge base.
3. If the user's question is not covered by the sample knowledge base (e.g., another university, PhD rules, revaluation fees, hostel rules, etc.), set coveredInSampleKb to false, ruleReferences to [], and clearly state that the topic is not covered in the available sample rules.
4. Always note that these rules are sample demonstration data and not verified official university regulations.

SAMPLE / DEMONSTRATION KNOWLEDGE BASE:
${JSON.stringify(SAMPLE_UNIVERSITY_RULES, null, 2)}`;

export async function runUziSpecialist(
  rawInput: ConsultUziInput,
  options?: SpecialistRunOptions
): Promise<ConsultUziOutput> {
  const reason = `University & ATKT rule query${rawInput.university ? ` (${rawInput.university})` : ""}`;

  try {
    const input = ConsultUziInputSchema.parse(rawInput);

    await emitHandoff(options?.onHandoff, {
      specialist: "uzi",
      reason,
      message: `Consulting Uzi on ${input.university ?? "university"} ATKT & exam rules...`,
      status: "started",
    });

    const { data: llmResult, modelUsed, fallbackTriggered } =
      await executeSpecialistLlm({
        specialist: "uzi",
        system: UZI_SYSTEM_PROMPT,
        prompt: `University preference: ${input.university ?? "Not specified"}\nQuestion: ${input.question}`,
        schema: UziLlmOutputSchema,
        options,
      });

    const output = ConsultUziOutputSchema.parse({
      specialist: "uzi",
      reason,
      success: true,
      modelUsed,
      fallbackTriggered,
      isSampleData: true,
      disclaimer:
        "SAMPLE / DEMONSTRATION DATA — Verify with your official university circular.",
      university: llmResult.university,
      coveredInSampleKb: llmResult.coveredInSampleKb,
      ruleReferences: llmResult.ruleReferences,
      answer: llmResult.answer,
    });

    await emitHandoff(options?.onHandoff, {
      specialist: "uzi",
      reason,
      message: "Uzi completed rule consultation.",
      status: "completed",
    });

    return output;
  } catch (error) {
    await emitHandoff(options?.onHandoff, {
      specialist: "uzi",
      reason,
      message: `Uzi failed: ${toErrorMessage(error)}`,
      status: "failed",
    });

    return ConsultUziOutputSchema.parse({
      specialist: "uzi",
      reason,
      success: false,
      error: {
        code: error instanceof AppError ? error.code : "UZI_SPECIALIST_ERROR",
        message: toErrorMessage(error),
      },
    });
  }
}

// ---------------------------------------------------------------------------
// 2. KABIR – QUESTION BANK & EXAM PREP SPECIALIST
// ---------------------------------------------------------------------------

export const KabirMaterialTypeSchema = z.enum([
  "QBank",
  "IMP",
  "PYQ-style",
  "VIVA",
]);

export const ConsultKabirInputSchema = z.object({
  studentId: z.string().min(1),
  subject: z.string().min(1),
  module: z.string().min(1),
  type: KabirMaterialTypeSchema,
});

export const KabirQuestionSchema = z.object({
  question: z.string().min(1),
  difficulty: z.enum(["easy", "medium", "hard"]),
  marks: z.number().int().positive().optional(),
  answerOrExplanation: z.string().min(1),
});

const KabirLlmOutputSchema = z.object({
  title: z.string().min(1),
  questions: z.array(KabirQuestionSchema).min(1),
});

export const ConsultKabirOutputSchema = z.discriminatedUnion("success", [
  z.object({
    specialist: z.literal("kabir"),
    reason: z.string(),
    success: z.literal(true),
    modelUsed: z.string(),
    fallbackTriggered: z.boolean(),
    artifactId: z.string(),
    artifact: KabirArtifactSchema,
    isAiGeneratedPractice: z.boolean(),
    practiceLabel: z.string(),
    questions: z.array(KabirQuestionSchema).min(1),
  }),
  z.object({
    specialist: z.literal("kabir"),
    reason: z.string(),
    success: z.literal(false),
    error: SpecialistErrorSchema,
  }),
]);

export type ConsultKabirInput = z.infer<typeof ConsultKabirInputSchema>;
export type ConsultKabirOutput = z.infer<typeof ConsultKabirOutputSchema>;

const KABIR_SYSTEM_PROMPT = `You are Kabir, an engineering exam-prep and Question Bank specialist.
Generate focused, exam-ready academic questions for the requested subject, module, and material type:
- QBank: conceptual + numerical practice questions with clear step-by-step answers.
- IMP: high-yield module-wise important exam questions.
- PYQ-style: AI-generated practice questions modeled after university exam patterns (never claim they are real past papers).
- VIVA: crisp oral/viva-voce questions with concise direct answers.
Include difficulty levels ("easy", "medium", "hard") and clear answers/explanations.`;

function mapKabirTypeToPackType(
  type: z.infer<typeof KabirMaterialTypeSchema>
): KabirPackType {
  switch (type) {
    case "QBank":
    case "IMP":
      return "qbank";
    case "PYQ-style":
      return "pyq_pack";
    case "VIVA":
      return "viva_imp";
  }
}

export async function runKabirSpecialist(
  rawInput: ConsultKabirInput,
  options?: SpecialistRunOptions
): Promise<ConsultKabirOutput> {
  const reason = `Generate ${rawInput.type} for ${rawInput.subject} (${rawInput.module})`;

  try {
    const input = ConsultKabirInputSchema.parse(rawInput);
    const db = await getDatabase();
    const student = await getStudentById(input.studentId);
    const subject = resolveStudentSubject(student, input.subject);

    await emitHandoff(options?.onHandoff, {
      specialist: "kabir",
      reason,
      message: `Consulting Kabir for a ${subject.subjectName} ${input.type}...`,
      status: "started",
    });

    const { data: llmResult, modelUsed, fallbackTriggered } =
      await executeSpecialistLlm({
        specialist: "kabir",
        system: KABIR_SYSTEM_PROMPT,
        prompt: `Student: ${student.name} (Semester ${student.semester}, ${student.university})\nSubject: ${subject.subjectName} (${subject.subjectCode})\nModule: ${input.module}\nMaterial Type: ${input.type}\nGenerate 4 structured questions.`,
        schema: KabirLlmOutputSchema,
        options,
      });

    const isPyqStyle = input.type === "PYQ-style";
    const practiceLabel = isPyqStyle
      ? "AI-generated practice questions (not actual university PYQs)"
      : "AI-generated study practice material";

    const artifactId = `kabir-${student.studentId}-${subject.subjectId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const todayIso = db.generatedAt.slice(0, 10);

    const artifactTitle =
      isPyqStyle && !llmResult.title.toLowerCase().includes("ai-generated")
        ? `${llmResult.title} (AI-Generated Practice)`
        : llmResult.title;

    const newArtifact: KabirArtifact = KabirArtifactSchema.parse({
      id: artifactId,
      type: mapKabirTypeToPackType(input.type),
      title: artifactTitle,
      subjectId: subject.subjectId,
      subjectName: subject.subjectName,
      moduleName: input.module,
      itemCount: llmResult.questions.length,
      savedAt: todayIso,
    });

    const nextDb = structuredClone(db);
    const targetStudent = nextDb.students.find(
      (s) => s.studentId === student.studentId
    );
    const targetSubject = targetStudent?.subjects.find(
      (s) => s.subjectId === subject.subjectId
    );
    if (!targetSubject) {
      throw new AppError("Failed to locate target subject for persistence.", {
        statusCode: 500,
        code: "PERSISTENCE_TARGET_MISSING",
      });
    }

    targetSubject.savedArtifacts.kabirPacks.push(newArtifact);
    await updateDatabase(nextDb);

    const output = ConsultKabirOutputSchema.parse({
      specialist: "kabir",
      reason,
      success: true,
      modelUsed,
      fallbackTriggered,
      artifactId: newArtifact.id,
      artifact: newArtifact,
      isAiGeneratedPractice: isPyqStyle,
      practiceLabel,
      questions: llmResult.questions,
    });

    await emitHandoff(options?.onHandoff, {
      specialist: "kabir",
      reason,
      message: `Kabir saved "${newArtifact.title}" (${newArtifact.id}).`,
      status: "completed",
    });

    return output;
  } catch (error) {
    await emitHandoff(options?.onHandoff, {
      specialist: "kabir",
      reason,
      message: `Kabir failed: ${toErrorMessage(error)}`,
      status: "failed",
    });

    return ConsultKabirOutputSchema.parse({
      specialist: "kabir",
      reason,
      success: false,
      error: {
        code:
          error instanceof AppError ? error.code : "KABIR_SPECIALIST_ERROR",
        message: toErrorMessage(error),
      },
    });
  }
}

// ---------------------------------------------------------------------------
// 3. LILIC – CONCEPT DOUBT SPECIALIST
// ---------------------------------------------------------------------------

export const ConsultLilicInputSchema = z.object({
  studentId: z.string().min(1),
  subject: z.string().min(1),
  concept: z.string().min(2),
});

const LilicLlmOutputSchema = z.object({
  concept: z.string().min(1),
  simpleExplanation: z.string().min(1),
  detailedExplanation: z.string().min(1),
  example: z.string().min(1),
  keyTakeaways: z.array(z.string().min(1)).min(1),
});

export const ConsultLilicOutputSchema = z.discriminatedUnion("success", [
  z.object({
    specialist: z.literal("lilic"),
    reason: z.string(),
    success: z.literal(true),
    modelUsed: z.string(),
    fallbackTriggered: z.boolean(),
    studentId: z.string(),
    subjectName: z.string(),
    concept: z.string(),
    simpleExplanation: z.string(),
    detailedExplanation: z.string(),
    example: z.string(),
    keyTakeaways: z.array(z.string()),
  }),
  z.object({
    specialist: z.literal("lilic"),
    reason: z.string(),
    success: z.literal(false),
    error: SpecialistErrorSchema,
  }),
]);

export type ConsultLilicInput = z.infer<typeof ConsultLilicInputSchema>;
export type ConsultLilicOutput = z.infer<typeof ConsultLilicOutputSchema>;

const LILIC_SYSTEM_PROMPT = `You are Lilic, an engineering concept & academic doubt specialist.
Break down complex engineering concepts into:
1. A simple intuitive explanation.
2. A step-by-step detailed technical explanation adapted to the student's semester and performance level.
3. A concrete engineering example or worked walkthrough.
4. Concise key takeaways for exam revision.`;

export async function runLilicSpecialist(
  rawInput: ConsultLilicInput,
  options?: SpecialistRunOptions
): Promise<ConsultLilicOutput> {
  const reason = `Explain concept "${rawInput.concept}" in ${rawInput.subject}`;

  try {
    const input = ConsultLilicInputSchema.parse(rawInput);
    const student = await getStudentById(input.studentId);
    const subject = resolveStudentSubject(student, input.subject);

    await emitHandoff(options?.onHandoff, {
      specialist: "lilic",
      reason,
      message: `Consulting Lilic for a concept explanation on ${input.concept}...`,
      status: "started",
    });

    const { data: llmResult, modelUsed, fallbackTriggered } =
      await executeSpecialistLlm({
        specialist: "lilic",
        system: LILIC_SYSTEM_PROMPT,
        prompt: `Student: ${student.name} (Semester ${student.semester}, Status: ${student.status})\nSubject: ${subject.subjectName} (Overall performance: ${subject.performance.overallPerformance}%)\nConcept / Doubt: ${input.concept}`,
        schema: LilicLlmOutputSchema,
        options,
      });

    const output = ConsultLilicOutputSchema.parse({
      specialist: "lilic",
      reason,
      success: true,
      modelUsed,
      fallbackTriggered,
      studentId: student.studentId,
      subjectName: subject.subjectName,
      concept: llmResult.concept,
      simpleExplanation: llmResult.simpleExplanation,
      detailedExplanation: llmResult.detailedExplanation,
      example: llmResult.example,
      keyTakeaways: llmResult.keyTakeaways,
    });

    await emitHandoff(options?.onHandoff, {
      specialist: "lilic",
      reason,
      message: `Lilic completed explanation for "${llmResult.concept}".`,
      status: "completed",
    });

    return output;
  } catch (error) {
    await emitHandoff(options?.onHandoff, {
      specialist: "lilic",
      reason,
      message: `Lilic failed: ${toErrorMessage(error)}`,
      status: "failed",
    });

    return ConsultLilicOutputSchema.parse({
      specialist: "lilic",
      reason,
      success: false,
      error: {
        code:
          error instanceof AppError ? error.code : "LILIC_SPECIALIST_ERROR",
        message: toErrorMessage(error),
      },
    });
  }
}

// ---------------------------------------------------------------------------
// PART 5: SPECIALIST TOOL EXPORTS (AI SDK tool() helper)
// ---------------------------------------------------------------------------

export function createSpecialistTools(options?: SpecialistRunOptions) {
  const traceRecorder = options?.traceRecorder;

  const consult_uzi = tool({
    description:
      "Consult Uzi, the university & ATKT rules specialist, for questions about sample MU or GTU ATKT limits, passing criteria, grace marks, and carry-forward eligibility.",
    inputSchema: ConsultUziInputSchema,
    outputSchema: ConsultUziOutputSchema,
    execute: async (input) =>
      traceToolExecution("consult_uzi", input, traceRecorder, () =>
        runUziSpecialist(input, options)
      ),
  });

  const consult_kabir = tool({
    description:
      "Consult Kabir, the Question Bank & exam-prep specialist, to generate and persist a QBank, IMP, PYQ-style practice pack, or VIVA IMPs for a student's subject and module.",
    inputSchema: ConsultKabirInputSchema,
    outputSchema: ConsultKabirOutputSchema,
    execute: async (input) =>
      traceToolExecution("consult_kabir", input, traceRecorder, () =>
        runKabirSpecialist(input, options)
      ),
  });

  const consult_lilic = tool({
    description:
      "Consult Lilic, the concept & academic doubt specialist, for a clear step-by-step explanation, practical example, and key takeaways.",
    inputSchema: ConsultLilicInputSchema,
    outputSchema: ConsultLilicOutputSchema,
    execute: async (input) =>
      traceToolExecution("consult_lilic", input, traceRecorder, () =>
        runLilicSpecialist(input, options)
      ),
  });

  return { consult_uzi, consult_kabir, consult_lilic };
}

const defaultTools = createSpecialistTools();

export const consult_uzi = defaultTools.consult_uzi;
export const consult_kabir = defaultTools.consult_kabir;
export const consult_lilic = defaultTools.consult_lilic;
