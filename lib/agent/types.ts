import { z } from "zod";
import {
  ExamScheduleSchema,
  KabirArtifactSchema,
  KabirPackTypeSchema,
  LilicDoubtArtifactSchema,
  MaterialCategoryProgressSchema,
  ModuleScoreSchema,
  PlutoNoteArtifactSchema,
  SavedArtifactsSchema,
  StudentDatabaseSchema,
  StudentSchema,
  StudentStatusSchema,
  StudyMaterialProgressSchema,
  StudyPlanTaskSchema,
  StudySlotSchema,
  StudyStatsSchema,
  StudyTaskPrioritySchema,
  StudyTaskStatusSchema,
  SubjectModuleSchema,
  SubjectPerformanceSchema,
  SubjectSchema,
} from "./schemas";

export type MaterialCategoryProgress = z.infer<
  typeof MaterialCategoryProgressSchema
>;
export type SubjectModule = z.infer<typeof SubjectModuleSchema>;
export type StudyMaterialProgress = z.infer<typeof StudyMaterialProgressSchema>;
export type StudyStats = z.infer<typeof StudyStatsSchema>;
export type ModuleScore = z.infer<typeof ModuleScoreSchema>;
export type SubjectPerformance = z.infer<typeof SubjectPerformanceSchema>;
export type PlutoNoteArtifact = z.infer<typeof PlutoNoteArtifactSchema>;
export type KabirPackType = z.infer<typeof KabirPackTypeSchema>;
export type KabirArtifact = z.infer<typeof KabirArtifactSchema>;
export type LilicDoubtArtifact = z.infer<typeof LilicDoubtArtifactSchema>;
export type SavedArtifacts = z.infer<typeof SavedArtifactsSchema>;
export type Subject = z.infer<typeof SubjectSchema>;
export type StudyTaskStatus = z.infer<typeof StudyTaskStatusSchema>;
export type StudyTaskPriority = z.infer<typeof StudyTaskPrioritySchema>;
export type StudyPlanTask = z.infer<typeof StudyPlanTaskSchema>;
export type ExamSchedule = z.infer<typeof ExamScheduleSchema>;
export type StudySlot = z.infer<typeof StudySlotSchema>;
export type StudentStatus = z.infer<typeof StudentStatusSchema>;
export type Student = z.infer<typeof StudentSchema>;
export type StudentDatabase = z.infer<typeof StudentDatabaseSchema>;
