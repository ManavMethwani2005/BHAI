import { z } from "zod";

export const IsoDateStringSchema = z
  .string()
  .min(1, "Date string cannot be empty")
  .refine((val) => !Number.isNaN(Date.parse(val)), {
    message: "Must be a valid ISO date string",
  });

export const MaterialCategoryProgressSchema = z
  .object({
    total: z.number().int().nonnegative(),
    completed: z.number().int().nonnegative(),
    remaining: z.number().int().nonnegative(),
    completionPercentage: z.number().min(0).max(100),
    note: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.completed > data.total) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Completed (${data.completed}) cannot exceed total (${data.total})`,
        path: ["completed"],
      });
    }
    const expectedRemaining = data.total - data.completed;
    if (data.remaining !== expectedRemaining) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Remaining (${data.remaining}) must equal total - completed (${expectedRemaining})`,
        path: ["remaining"],
      });
    }
    const expectedPct =
      data.total === 0 ? 0 : Math.round((data.completed / data.total) * 100);
    if (data.completionPercentage !== expectedPct) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Completion percentage (${data.completionPercentage}) must match Math.round((completed / total) * 100) (${expectedPct})`,
        path: ["completionPercentage"],
      });
    }
  });

export const SubjectModuleSchema = z.object({
  moduleNumber: z.number().int().positive(),
  moduleName: z.string().min(1),
});

export const StudyMaterialProgressSchema = z.object({
  bhNotes: MaterialCategoryProgressSchema,
  pyqs: MaterialCategoryProgressSchema,
  vivaImps: MaterialCategoryProgressSchema,
  qbanks: MaterialCategoryProgressSchema,
});

export const StudyStatsSchema = z.object({
  readingHours: z.number().nonnegative(),
  dailyTargetHours: z.number().positive(),
  studyStreakDays: z.number().int().nonnegative(),
});

export const ModuleScoreSchema = z
  .object({
    moduleNumber: z.number().int().positive(),
    moduleName: z.string().min(1),
    score: z.number().min(0),
    maxScore: z.number().positive(),
  })
  .superRefine((data, ctx) => {
    if (data.score > data.maxScore) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Score (${data.score}) cannot exceed maxScore (${data.maxScore})`,
        path: ["score"],
      });
    }
  });

export const SubjectPerformanceSchema = z.object({
  quizScores: z.array(ModuleScoreSchema).min(1),
  labScores: z.array(ModuleScoreSchema).min(1),
  overallPerformance: z.number().min(0).max(100),
});

export const PlutoNoteArtifactSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  subjectId: z.string().min(1),
  subjectName: z.string().min(1),
  moduleName: z.string().min(1).optional(),
  summary: z.string().min(1).optional(),
  savedAt: IsoDateStringSchema,
});

export const KabirPackTypeSchema = z.enum([
  "qbank",
  "pyq_pack",
  "viva_imp",
  "formula_list",
]);

export const KabirArtifactSchema = z.object({
  id: z.string().min(1),
  type: KabirPackTypeSchema,
  title: z.string().min(1),
  subjectId: z.string().min(1),
  subjectName: z.string().min(1),
  moduleName: z.string().min(1).optional(),
  itemCount: z.number().int().positive().optional(),
  savedAt: IsoDateStringSchema,
});

export const LilicDoubtArtifactSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  subjectId: z.string().min(1),
  subjectName: z.string().min(1),
  moduleName: z.string().min(1).optional(),
  resolved: z.boolean(),
  savedAt: IsoDateStringSchema,
});

export const SavedArtifactsSchema = z.object({
  plutoNotes: z.array(PlutoNoteArtifactSchema),
  kabirPacks: z.array(KabirArtifactSchema),
  lilicDoubts: z.array(LilicDoubtArtifactSchema),
});

export const SubjectSchema = z.object({
  subjectId: z.string().min(1),
  subjectName: z.string().min(1),
  subjectCode: z.string().min(1),
  isAtkt: z.boolean(),
  modules: z.array(SubjectModuleSchema).min(1),
  materialProgress: StudyMaterialProgressSchema,
  studyStats: StudyStatsSchema,
  performance: SubjectPerformanceSchema,
  savedArtifacts: SavedArtifactsSchema,
});

export const StudyTaskStatusSchema = z.enum([
  "pending",
  "completed",
  "overdue",
]);

export const StudyTaskPrioritySchema = z.enum(["low", "medium", "high"]);

export const StudyPlanTaskSchema = z.object({
  taskId: z.string().min(1),
  title: z.string().min(1),
  subjectId: z.string().min(1),
  subjectName: z.string().min(1),
  moduleName: z.string().min(1),
  scheduledDate: IsoDateStringSchema,
  durationMinutes: z.number().int().positive(),
  status: StudyTaskStatusSchema,
  priority: StudyTaskPrioritySchema,
});

export const ExamScheduleSchema = z.object({
  examId: z.string().min(1),
  subjectId: z.string().min(1),
  subjectName: z.string().min(1),
  examDate: IsoDateStringSchema,
  daysRemaining: z.number().int().nonnegative(),
  isAtktExam: z.boolean(),
});

export const StudySlotSchema = z.object({
  slotId: z.string().min(1),
  date: IsoDateStringSchema,
  startTime: z.string().min(1),
  endTime: z.string().min(1),
  durationMinutes: z.number().int().positive(),
  label: z.string().min(1),
});

export const StudentStatusSchema = z.enum([
  "At-risk student",
  "Exam-week student",
  "On-track student",
]);

export const StudentSchema = z
  .object({
    studentId: z.string().min(1),
    name: z.string().min(1),
    semester: z.number().int().min(1).max(8),
    branch: z.string().min(1),
    university: z.string().min(1),
    status: StudentStatusSchema,
    atktSubjects: z.array(z.string()),
    subjects: z.array(SubjectSchema).length(3),
    studyPlan: z.array(StudyPlanTaskSchema),
    exams: z.array(ExamScheduleSchema).min(1),
    availableStudySlots: z.array(StudySlotSchema),
  })
  .superRefine((student, ctx) => {
    const subjectIds = new Set(student.subjects.map((s) => s.subjectId));

    for (const task of student.studyPlan) {
      if (!subjectIds.has(task.subjectId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Study plan task "${task.taskId}" references unknown subjectId "${task.subjectId}"`,
          path: ["studyPlan"],
        });
      }
    }

    for (const exam of student.exams) {
      if (!subjectIds.has(exam.subjectId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Exam "${exam.examId}" references unknown subjectId "${exam.subjectId}"`,
          path: ["exams"],
        });
      }
    }
  });

export const StudentDatabaseSchema = z
  .object({
    version: z.string().min(1),
    generatedAt: IsoDateStringSchema,
    students: z.array(StudentSchema).length(3),
  })
  .superRefine((db, ctx) => {
    const studentIds = new Set<string>();
    const artifactIds = new Set<string>();

    for (const student of db.students) {
      if (studentIds.has(student.studentId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate studentId "${student.studentId}"`,
          path: ["students"],
        });
      }
      studentIds.add(student.studentId);

      for (const subject of student.subjects) {
        const allArtifacts = [
          ...subject.savedArtifacts.plutoNotes,
          ...subject.savedArtifacts.kabirPacks,
          ...subject.savedArtifacts.lilicDoubts,
        ];

        for (const artifact of allArtifacts) {
          if (artifactIds.has(artifact.id)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Duplicate artifact id "${artifact.id}"`,
              path: ["students"],
            });
          }
          artifactIds.add(artifact.id);
        }
      }
    }
  });

// ---------------------------------------------------------------------------
// Chat History Record Schemas
// ---------------------------------------------------------------------------

export const ChatToolActivitySchema = z.object({
  id: z.string().min(1),
  toolName: z.string().min(1),
  label: z.string().min(1),
  status: z.enum(["running", "completed", "failed"]),
  error: z.string().optional(),
});

export const ChatHandoffRecordSchema = z.object({
  id: z.string().min(1),
  specialist: z.enum(["uzi", "kabir", "lilic"]),
  reason: z.string(),
  message: z.string(),
  timestamp: z.string(),
  status: z.enum(["started", "completed", "failed"]),
});

export const ChatActionCardRecordSchema = z.object({
  type: z.enum([
    "SCHEDULE_REVISION",
    "OPEN_PLUTO_NOTE",
    "OPEN_KABIR_PACK",
    "START_QUIZ",
    "ASK_UZI_RULE",
  ]),
  title: z.string().min(1),
  description: z.string().min(1),
  status: z.enum(["persisted", "recommended", "existing_artifact"]),
  payload: z.record(z.string(), z.unknown()),
});

export const ChatMessageRecordSchema = z.object({
  id: z.string().min(1),
  studentId: z.string().min(1),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  toolActivities: z.array(ChatToolActivitySchema).optional(),
  handoffs: z.array(ChatHandoffRecordSchema).optional(),
  actionCards: z.array(ChatActionCardRecordSchema).optional(),
  trace: z.record(z.string(), z.unknown()).optional(),
  error: z.string().optional(),
  createdAt: z.string().optional(),
});
