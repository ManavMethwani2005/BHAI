import { tool } from "ai";
import { z } from "zod";
import { getDatabase, getStudentById, updateDatabase } from "./db";
import {
  ExamScheduleSchema,
  IsoDateStringSchema,
  KabirArtifactSchema,
  LilicDoubtArtifactSchema,
  PlutoNoteArtifactSchema,
  StudentStatusSchema,
  StudyMaterialProgressSchema,
  StudyPlanTaskSchema,
  StudyStatsSchema,
  StudyTaskPrioritySchema,
} from "./schemas";
import type {
  KabirArtifact,
  LilicDoubtArtifact,
  PlutoNoteArtifact,
  Student,
  Subject,
} from "./types";
import { AppError } from "@/lib/utils/errors";
import { traceToolExecution, type ToolTraceRecorder } from "./trace";

// ---------------------------------------------------------------------------
// Shared helpers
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

function resolveSubject(student: Student, subjectQuery: string): Subject {
  const normalized = subjectQuery.trim().toLowerCase();
  if (!normalized) {
    throw new AppError("Subject query cannot be empty.", {
      statusCode: 400,
      code: "INVALID_SUBJECT_QUERY",
    });
  }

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
      `Unknown subject "${subjectQuery}" for student "${student.studentId}". Available subjects: ${available}.`,
      {
        statusCode: 404,
        code: "SUBJECT_NOT_FOUND",
      }
    );
  }

  return match;
}

function filterSubjects(student: Student, subjectQuery?: string): Subject[] {
  if (!subjectQuery || subjectQuery.trim() === "") {
    return student.subjects;
  }
  return [resolveSubject(student, subjectQuery)];
}

async function executeValidatedTool<
  TInputSchema extends z.ZodTypeAny,
  TOutputSchema extends z.ZodTypeAny,
>(
  toolName: string,
  inputSchema: TInputSchema,
  outputSchema: TOutputSchema,
  rawInput: unknown,
  traceRecorder: ToolTraceRecorder | undefined,
  handler: (input: z.infer<TInputSchema>) => Promise<z.infer<TOutputSchema>>
): Promise<z.infer<TOutputSchema>> {
  return traceToolExecution(toolName, rawInput, traceRecorder, async () => {
    const parsedInput = inputSchema.safeParse(rawInput);
    if (!parsedInput.success) {
      throw new AppError("Invalid tool input parameters.", {
        statusCode: 400,
        code: "INVALID_TOOL_INPUT",
        details: parsedInput.error.flatten(),
      });
    }

    const rawOutput = await handler(parsedInput.data);

    const parsedOutput = outputSchema.safeParse(rawOutput);
    if (!parsedOutput.success) {
      throw new AppError("Tool output failed schema validation.", {
        statusCode: 500,
        code: "INVALID_TOOL_OUTPUT",
        details: parsedOutput.error.flatten(),
      });
    }

    return parsedOutput.data;
  });
}

function addDaysIso(baseDateIso: string, days: number): string {
  const date = new Date(`${baseDateIso.slice(0, 10)}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// 1. get_student_progress
// ---------------------------------------------------------------------------

export const GetStudentProgressInputSchema = z.object({
  studentId: z.string().min(1, "studentId is required"),
  subject: z.string().min(1).optional(),
});

export const SubjectProgressOutputSchema = z.object({
  subjectId: z.string(),
  subjectName: z.string(),
  subjectCode: z.string(),
  isAtkt: z.boolean(),
  materialProgress: StudyMaterialProgressSchema,
  studyStats: StudyStatsSchema,
});

export const GetStudentProgressOutputSchema = z.object({
  student: z.object({
    studentId: z.string(),
    name: z.string(),
    semester: z.number().int(),
    branch: z.string(),
    university: z.string(),
    status: StudentStatusSchema,
    atktSubjects: z.array(z.string()),
  }),
  subjects: z.array(SubjectProgressOutputSchema).min(1),
});

function buildGetStudentProgress(traceRecorder?: ToolTraceRecorder) {
  return tool({
    description:
      "Retrieve a student's academic progress including subject-wise material completion (BH Notes, PYQs, VIVA IMPs, QBanks), reading hours vs daily target, and study streak. Optionally filter by subject name, ID, code, or alias (e.g. OS).",
    inputSchema: GetStudentProgressInputSchema,
    outputSchema: GetStudentProgressOutputSchema,
    execute: async (input) =>
      executeValidatedTool(
        "get_student_progress",
        GetStudentProgressInputSchema,
        GetStudentProgressOutputSchema,
        input,
        traceRecorder,
        async ({ studentId, subject }) => {
        const student = await getStudentById(studentId);
        const matchedSubjects = filterSubjects(student, subject);

        return {
          student: {
            studentId: student.studentId,
            name: student.name,
            semester: student.semester,
            branch: student.branch,
            university: student.university,
            status: student.status,
            atktSubjects: student.atktSubjects,
          },
          subjects: matchedSubjects.map((sub) => ({
            subjectId: sub.subjectId,
            subjectName: sub.subjectName,
            subjectCode: sub.subjectCode,
            isAtkt: sub.isAtkt,
            materialProgress: sub.materialProgress,
            studyStats: sub.studyStats,
          })),
        };
      }
    ),
  });
}

// ---------------------------------------------------------------------------
// 2. get_weak_topics
// ---------------------------------------------------------------------------

export const GetWeakTopicsInputSchema = z.object({
  studentId: z.string().min(1, "studentId is required"),
  subject: z.string().min(1).optional(),
});

export const NormalizedScoreSchema = z.object({
  score: z.number(),
  maxScore: z.number(),
  percentage: z.number().min(0).max(100),
});

export const WeakTopicEntrySchema = z.object({
  subjectId: z.string(),
  subjectName: z.string(),
  moduleNumber: z.number().int().positive(),
  moduleName: z.string(),
  quizScore: NormalizedScoreSchema.nullable(),
  labScore: NormalizedScoreSchema.nullable(),
  combinedPerformance: z.number().min(0).max(100),
  isWeak: z.boolean(),
  weaknessStatus: z.enum(["critical", "weak", "moderate", "strong"]),
});

export const GetWeakTopicsOutputSchema = z.object({
  studentId: z.string(),
  studentName: z.string(),
  thresholdPercentage: z.number(),
  weakTopicsCount: z.number().int().nonnegative(),
  topics: z.array(WeakTopicEntrySchema),
});

function classifyWeakness(
  pct: number
): "critical" | "weak" | "moderate" | "strong" {
  if (pct < 40) return "critical";
  if (pct < 50) return "weak";
  if (pct < 70) return "moderate";
  return "strong";
}

function buildGetWeakTopics(traceRecorder?: ToolTraceRecorder) {
  return tool({
    description:
      "Identify and rank modules by academic performance (weakest first) using available quiz and lab scores. Flags modules below 50%.",
    inputSchema: GetWeakTopicsInputSchema,
    outputSchema: GetWeakTopicsOutputSchema,
    execute: async (input) =>
      executeValidatedTool(
        "get_weak_topics",
        GetWeakTopicsInputSchema,
        GetWeakTopicsOutputSchema,
        input,
        traceRecorder,
        async ({ studentId, subject }) => {
        const student = await getStudentById(studentId);
        const matchedSubjects = filterSubjects(student, subject);
        const topics: z.infer<typeof WeakTopicEntrySchema>[] = [];

        for (const sub of matchedSubjects) {
          for (const mod of sub.modules) {
            const quiz = sub.performance.quizScores.find(
              (q) => q.moduleNumber === mod.moduleNumber
            );
            const lab = sub.performance.labScores.find(
              (l) => l.moduleNumber === mod.moduleNumber
            );

            if (!quiz && !lab) {
              continue;
            }

            const quizNormalized = quiz
              ? {
                  score: quiz.score,
                  maxScore: quiz.maxScore,
                  percentage: Math.round((quiz.score / quiz.maxScore) * 100),
                }
              : null;

            const labNormalized = lab
              ? {
                  score: lab.score,
                  maxScore: lab.maxScore,
                  percentage: Math.round((lab.score / lab.maxScore) * 100),
                }
              : null;

            const availableScores: number[] = [];
            if (quizNormalized) availableScores.push(quizNormalized.percentage);
            if (labNormalized) availableScores.push(labNormalized.percentage);

            const combinedPerformance = Math.round(
              availableScores.reduce((sum, v) => sum + v, 0) /
                availableScores.length
            );

            topics.push({
              subjectId: sub.subjectId,
              subjectName: sub.subjectName,
              moduleNumber: mod.moduleNumber,
              moduleName: mod.moduleName,
              quizScore: quizNormalized,
              labScore: labNormalized,
              combinedPerformance,
              isWeak: combinedPerformance < 50,
              weaknessStatus: classifyWeakness(combinedPerformance),
            });
          }
        }

        topics.sort((a, b) => a.combinedPerformance - b.combinedPerformance);

        return {
          studentId: student.studentId,
          studentName: student.name,
          thresholdPercentage: 50,
          weakTopicsCount: topics.filter((t) => t.isWeak).length,
          topics,
        };
      }
    ),
  });
}

// ---------------------------------------------------------------------------
// 3. get_agent_artifacts
// ---------------------------------------------------------------------------

export const GetAgentArtifactsInputSchema = z.object({
  studentId: z.string().min(1, "studentId is required"),
  subject: z.string().min(1).optional(),
});

export const GetAgentArtifactsOutputSchema = z.object({
  studentId: z.string(),
  studentName: z.string(),
  pluto: z.array(PlutoNoteArtifactSchema),
  kabir: z.object({
    qbanks: z.array(KabirArtifactSchema),
    pyqPacks: z.array(KabirArtifactSchema),
    vivaImps: z.array(KabirArtifactSchema),
    formulaLists: z.array(KabirArtifactSchema),
  }),
  lilic: z.array(LilicDoubtArtifactSchema),
  totalCount: z.number().int().nonnegative(),
});

function buildGetAgentArtifacts(traceRecorder?: ToolTraceRecorder) {
  return tool({
    description:
      "Retrieve existing saved study artifacts created by specialist agents (Pluto notes, Kabir QBanks/PYQs/VIVA IMPs/formula lists, and Lilic doubts) from the database.",
    inputSchema: GetAgentArtifactsInputSchema,
    outputSchema: GetAgentArtifactsOutputSchema,
    execute: async (input) =>
      executeValidatedTool(
        "get_agent_artifacts",
        GetAgentArtifactsInputSchema,
        GetAgentArtifactsOutputSchema,
        input,
        traceRecorder,
        async ({ studentId, subject }) => {
        const student = await getStudentById(studentId);
        const matchedSubjects = filterSubjects(student, subject);

        const pluto: PlutoNoteArtifact[] = [];
        const qbanks: KabirArtifact[] = [];
        const pyqPacks: KabirArtifact[] = [];
        const vivaImps: KabirArtifact[] = [];
        const formulaLists: KabirArtifact[] = [];
        const lilic: LilicDoubtArtifact[] = [];

        for (const sub of matchedSubjects) {
          pluto.push(...sub.savedArtifacts.plutoNotes);
          lilic.push(...sub.savedArtifacts.lilicDoubts);
          for (const pack of sub.savedArtifacts.kabirPacks) {
            if (pack.type === "qbank") qbanks.push(pack);
            else if (pack.type === "pyq_pack") pyqPacks.push(pack);
            else if (pack.type === "viva_imp") vivaImps.push(pack);
            else if (pack.type === "formula_list") formulaLists.push(pack);
          }
        }

        const totalCount =
          pluto.length +
          qbanks.length +
          pyqPacks.length +
          vivaImps.length +
          formulaLists.length +
          lilic.length;

        return {
          studentId: student.studentId,
          studentName: student.name,
          pluto,
          kabir: {
            qbanks,
            pyqPacks,
            vivaImps,
            formulaLists,
          },
          lilic,
          totalCount,
        };
      }
    ),
  });
}

// ---------------------------------------------------------------------------
// 4. get_study_plan
// ---------------------------------------------------------------------------

export const StudyPlanRangeSchema = z.enum(["today", "3days", "week"]);

export const GetStudyPlanInputSchema = z.object({
  studentId: z.string().min(1, "studentId is required"),
  range: StudyPlanRangeSchema,
});

export const GetStudyPlanOutputSchema = z.object({
  studentId: z.string(),
  studentName: z.string(),
  range: StudyPlanRangeSchema,
  referenceDate: IsoDateStringSchema,
  rangeEndDate: IsoDateStringSchema,
  upcomingTasks: z.array(StudyPlanTaskSchema),
  completedTasks: z.array(StudyPlanTaskSchema),
  overdueTasks: z.array(StudyPlanTaskSchema),
  exams: z.array(ExamScheduleSchema),
});

function buildGetStudyPlan(traceRecorder?: ToolTraceRecorder) {
  return tool({
    description:
      "Retrieve the student's study schedule for a range (today, 3days, or week), including upcoming, completed, and overdue tasks along with upcoming exam dates and days remaining.",
    inputSchema: GetStudyPlanInputSchema,
    outputSchema: GetStudyPlanOutputSchema,
    execute: async (input) =>
      executeValidatedTool(
        "get_study_plan",
        GetStudyPlanInputSchema,
        GetStudyPlanOutputSchema,
        input,
        traceRecorder,
        async ({ studentId, range }) => {
        const db = await getDatabase();
        const student = await getStudentById(studentId);
        const referenceDate = db.generatedAt.slice(0, 10);
        const daysOffset = range === "today" ? 0 : range === "3days" ? 3 : 7;
        const rangeEndDate = addDaysIso(referenceDate, daysOffset);

        const completedTasks = student.studyPlan.filter(
          (t) => t.status === "completed"
        );
        const overdueTasks = student.studyPlan.filter(
          (t) => t.status === "overdue"
        );
        const upcomingTasks = student.studyPlan.filter((t) => {
          if (t.status !== "pending") return false;
          const dateKey = t.scheduledDate.slice(0, 10);
          return dateKey >= referenceDate && dateKey <= rangeEndDate;
        });

        const exams = [...student.exams].sort(
          (a, b) => a.daysRemaining - b.daysRemaining
        );

        return {
          studentId: student.studentId,
          studentName: student.name,
          range,
          referenceDate,
          rangeEndDate,
          upcomingTasks,
          completedTasks,
          overdueTasks,
          exams,
        };
      }
    ),
  });
}

// ---------------------------------------------------------------------------
// 5. mutate_study_plan_or_recommend_action
// ---------------------------------------------------------------------------

export const ScheduleRevisionActionSchema = z.object({
  type: z.literal("SCHEDULE_REVISION"),
  subject: z.string().min(1),
  module: z.string().min(1),
  taskTitle: z.string().min(1),
  scheduledDate: IsoDateStringSchema,
  durationMinutes: z.number().int().positive(),
  priority: StudyTaskPrioritySchema,
});

export const OpenPlutoNoteActionSchema = z.object({
  type: z.literal("OPEN_PLUTO_NOTE"),
  noteId: z.string().min(1),
});

export const OpenKabirPackActionSchema = z.object({
  type: z.literal("OPEN_KABIR_PACK"),
  packId: z.string().min(1),
});

export const StartQuizActionSchema = z.object({
  type: z.literal("START_QUIZ"),
  subject: z.string().min(1),
  module: z.string().min(1),
});

export const AskUziRuleActionSchema = z.object({
  type: z.literal("ASK_UZI_RULE"),
  topic: z.string().min(1),
  question: z.string().min(1).optional(),
});

export const AgentActionInputSchema = z.discriminatedUnion("type", [
  ScheduleRevisionActionSchema,
  OpenPlutoNoteActionSchema,
  OpenKabirPackActionSchema,
  StartQuizActionSchema,
  AskUziRuleActionSchema,
]);

export const MutateOrRecommendInputSchema = z.object({
  studentId: z.string().min(1, "studentId is required"),
  action: AgentActionInputSchema,
});

export const ActionCardSchema = z.object({
  type: z.string().min(1),
  label: z.string().min(1),
  payload: z.record(z.string(), z.unknown()),
});

export const MutateOrRecommendOutputSchema = z.object({
  studentId: z.string(),
  persisted: z.boolean(),
  actionCard: ActionCardSchema,
  createdTask: StudyPlanTaskSchema.optional(),
  updatedStudyPlan: z.array(StudyPlanTaskSchema).optional(),
});

function buildMutateStudyPlanOrRecommendAction(
  traceRecorder?: ToolTraceRecorder
) {
  return tool({
    description:
      "Persist a new revision task to the student's study plan (SCHEDULE_REVISION) or return a validated structured action card (OPEN_PLUTO_NOTE, OPEN_KABIR_PACK, START_QUIZ, ASK_UZI_RULE).",
    inputSchema: MutateOrRecommendInputSchema,
    outputSchema: MutateOrRecommendOutputSchema,
    execute: async (input) =>
      executeValidatedTool(
        "mutate_study_plan_or_recommend_action",
        MutateOrRecommendInputSchema,
        MutateOrRecommendOutputSchema,
        input,
        traceRecorder,
        async ({ studentId, action }) => {
        const db = await getDatabase();
        const student = await getStudentById(studentId);

        switch (action.type) {
          case "SCHEDULE_REVISION": {
            const matchedSubject = resolveSubject(student, action.subject);
            const uniqueSuffix = Math.random().toString(36).slice(2, 7);
            const newTask = {
              taskId: `task-${student.studentId}-${Date.now()}-${uniqueSuffix}`,
              title: action.taskTitle,
              subjectId: matchedSubject.subjectId,
              subjectName: matchedSubject.subjectName,
              moduleName: action.module,
              scheduledDate: action.scheduledDate,
              durationMinutes: action.durationMinutes,
              status: "pending" as const,
              priority: action.priority,
            };

            const nextDb = structuredClone(db);
            const targetStudent = nextDb.students.find(
              (s) => s.studentId === student.studentId
            );
            if (!targetStudent) {
              throw new AppError(`Unknown student ID "${studentId}".`, {
                statusCode: 404,
                code: "STUDENT_NOT_FOUND",
              });
            }
            targetStudent.studyPlan.push(newTask);

            const savedDb = await updateDatabase(nextDb);
            const updatedStudent = savedDb.students.find(
              (s) => s.studentId === student.studentId
            )!;

            return {
              studentId: student.studentId,
              persisted: true,
              actionCard: {
                type: "SCHEDULE_REVISION",
                label: `Scheduled: ${newTask.title}`,
                payload: {
                  taskId: newTask.taskId,
                  subjectId: newTask.subjectId,
                  subjectName: newTask.subjectName,
                  moduleName: newTask.moduleName,
                  scheduledDate: newTask.scheduledDate,
                  durationMinutes: newTask.durationMinutes,
                  priority: newTask.priority,
                },
              },
              createdTask: newTask,
              updatedStudyPlan: updatedStudent.studyPlan,
            };
          }

          case "OPEN_PLUTO_NOTE": {
            const note = student.subjects
              .flatMap((s) => s.savedArtifacts.plutoNotes)
              .find((n) => n.id === action.noteId);

            if (!note) {
              throw new AppError(
                `Pluto note "${action.noteId}" was not found for student "${student.studentId}".`,
                {
                  statusCode: 404,
                  code: "ARTIFACT_NOT_FOUND",
                }
              );
            }

            return {
              studentId: student.studentId,
              persisted: false,
              actionCard: {
                type: "OPEN_PLUTO_NOTE",
                label: `Open Pluto Note: ${note.title}`,
                payload: {
                  noteId: note.id,
                  title: note.title,
                  subjectId: note.subjectId,
                  subjectName: note.subjectName,
                  ...(note.moduleName ? { moduleName: note.moduleName } : {}),
                  savedAt: note.savedAt,
                },
              },
            };
          }

          case "OPEN_KABIR_PACK": {
            const pack = student.subjects
              .flatMap((s) => s.savedArtifacts.kabirPacks)
              .find((p) => p.id === action.packId);

            if (!pack) {
              throw new AppError(
                `Kabir pack "${action.packId}" was not found for student "${student.studentId}".`,
                {
                  statusCode: 404,
                  code: "ARTIFACT_NOT_FOUND",
                }
              );
            }

            return {
              studentId: student.studentId,
              persisted: false,
              actionCard: {
                type: "OPEN_KABIR_PACK",
                label: `Open Kabir Pack: ${pack.title}`,
                payload: {
                  packId: pack.id,
                  packType: pack.type,
                  title: pack.title,
                  subjectId: pack.subjectId,
                  subjectName: pack.subjectName,
                  ...(pack.moduleName ? { moduleName: pack.moduleName } : {}),
                  savedAt: pack.savedAt,
                },
              },
            };
          }

          case "START_QUIZ": {
            const matchedSubject = resolveSubject(student, action.subject);
            return {
              studentId: student.studentId,
              persisted: false,
              actionCard: {
                type: "START_QUIZ",
                label: `Start Quiz: ${matchedSubject.subjectName} — ${action.module}`,
                payload: {
                  subjectId: matchedSubject.subjectId,
                  subjectName: matchedSubject.subjectName,
                  module: action.module,
                },
              },
            };
          }

          case "ASK_UZI_RULE": {
            return {
              studentId: student.studentId,
              persisted: false,
              actionCard: {
                type: "ASK_UZI_RULE",
                label: `Consult Uzi: ${action.topic}`,
                payload: {
                  studentId: student.studentId,
                  university: student.university,
                  semester: student.semester,
                  atktSubjects: student.atktSubjects,
                  topic: action.topic,
                  ...(action.question ? { question: action.question } : {}),
                },
              },
            };
          }
        }
      }
    ),
  });
}

export function createBackendTools(options?: {
  traceRecorder?: ToolTraceRecorder;
}) {
  const recorder = options?.traceRecorder;
  return {
    get_student_progress: buildGetStudentProgress(recorder),
    get_weak_topics: buildGetWeakTopics(recorder),
    get_agent_artifacts: buildGetAgentArtifacts(recorder),
    get_study_plan: buildGetStudyPlan(recorder),
    mutate_study_plan_or_recommend_action:
      buildMutateStudyPlanOrRecommendAction(recorder),
  };
}

const defaultBackendTools = createBackendTools();

export const get_student_progress = defaultBackendTools.get_student_progress;
export const get_weak_topics = defaultBackendTools.get_weak_topics;
export const get_agent_artifacts = defaultBackendTools.get_agent_artifacts;
export const get_study_plan = defaultBackendTools.get_study_plan;
export const mutate_study_plan_or_recommend_action =
  defaultBackendTools.mutate_study_plan_or_recommend_action;
