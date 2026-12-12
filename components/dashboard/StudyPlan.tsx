"use client";

import type { Student } from "@/lib/agent/types";
import { CalendarIcon } from "@/components/ui/Icons";

interface StudyPlanProps {
  student: Student;
}

export function StudyPlan({ student }: StudyPlanProps) {
  const sortedExams = [...student.exams].sort(
    (a, b) => a.daysRemaining - b.daysRemaining
  );

  const overdue = student.studyPlan.filter((t) => t.status === "overdue");
  const pending = student.studyPlan.filter((t) => t.status === "pending");
  const completed = student.studyPlan.filter((t) => t.status === "completed");
  const orderedTasks = [...overdue, ...pending, ...completed];

  return (
    <section
      id="study-plan-section"
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
            <CalendarIcon className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Exams & Study Plan
            </h3>
            <p className="text-xs text-slate-500">
              {overdue.length} overdue • {pending.length} pending •{" "}
              {completed.length} completed
            </p>
          </div>
        </div>
      </div>

      {/* Upcoming Exams */}
      <div className="mt-3">
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          Upcoming Exams
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {sortedExams.map((exam) => (
            <div
              key={exam.examId}
              className={`rounded-xl border p-2.5 text-xs ${
                exam.isAtktExam
                  ? "border-rose-200 bg-rose-50/60"
                  : "border-slate-100 bg-slate-50/70"
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-semibold text-slate-900 truncate">
                  {exam.subjectName}
                </span>
                {exam.isAtktExam && (
                  <span className="shrink-0 rounded bg-rose-100 px-1 py-0.5 text-[10px] font-semibold text-rose-700">
                    ATKT
                  </span>
                )}
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-slate-600">
                <span>{exam.examDate}</span>
                <span className="font-semibold text-indigo-700">
                  {exam.daysRemaining}d left
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Study Tasks */}
      <div className="mt-4">
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          Study Tasks ({orderedTasks.length})
        </div>
        {orderedTasks.length === 0 ? (
          <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500">
            No study tasks scheduled yet.
          </p>
        ) : (
          <div className="space-y-1.5">
            {orderedTasks.map((task) => {
              const badgeStyles =
                task.status === "overdue"
                  ? "bg-rose-100 text-rose-700"
                  : task.status === "completed"
                    ? "bg-emerald-100 text-emerald-700"
                    : "bg-indigo-100 text-indigo-700";

              const statusLabel =
                task.status === "overdue"
                  ? "! Overdue"
                  : task.status === "completed"
                    ? "✓ Completed"
                    : "• Pending";

              return (
                <div
                  key={task.taskId}
                  className="flex items-start justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div
                      className={`font-medium ${
                        task.status === "completed"
                          ? "text-slate-500 line-through"
                          : "text-slate-900"
                      }`}
                    >
                      {task.title}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {task.subjectName} • {task.moduleName} •{" "}
                      {task.scheduledDate} • {task.durationMinutes}m
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${badgeStyles}`}
                  >
                    {statusLabel}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
