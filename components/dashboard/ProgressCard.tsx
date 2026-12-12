"use client";

import type { Student } from "@/lib/agent/types";
import { BookOpenIcon } from "@/components/ui/Icons";

interface ProgressCardProps {
  student: Student;
}

export function ProgressCard({ student }: ProgressCardProps) {
  const subjectAverages = student.subjects.map((sub) => {
    const cats = [
      sub.materialProgress.bhNotes.completionPercentage,
      sub.materialProgress.pyqs.completionPercentage,
      sub.materialProgress.vivaImps.completionPercentage,
      sub.materialProgress.qbanks.completionPercentage,
    ];
    return Math.round(cats.reduce((a, b) => a + b, 0) / cats.length);
  });

  const overallPct = Math.round(
    subjectAverages.reduce((a, b) => a + b, 0) / subjectAverages.length
  );

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
            <BookOpenIcon className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Study Progress
            </h3>
            <p className="text-xs text-slate-500">
              Overall material completion across {student.subjects.length} subjects
            </p>
          </div>
        </div>
        <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700">
          {overallPct}% overall
        </span>
      </div>

      <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
        <div
          className="h-full rounded-full bg-indigo-600 transition-all duration-300"
          style={{ width: `${overallPct}%` }}
        />
      </div>

      <div className="mt-4 space-y-3">
        {student.subjects.map((sub) => {
          const { bhNotes, pyqs, vivaImps, qbanks } = sub.materialProgress;
          return (
            <div
              key={sub.subjectId}
              className="rounded-xl border border-slate-100 bg-slate-50/70 p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-semibold text-slate-900">
                      {sub.subjectName}
                    </span>
                    {sub.isAtkt && (
                      <span className="shrink-0 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                        ATKT
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {sub.subjectCode} • {sub.studyStats.readingHours}h read /{" "}
                    {sub.studyStats.dailyTargetHours}h target •{" "}
                    {sub.studyStats.studyStreakDays}d streak
                  </p>
                </div>
                <span className="shrink-0 text-xs font-semibold text-slate-700">
                  Perf {sub.performance.overallPerformance}%
                </span>
              </div>

              <div className="mt-2.5 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
                <div className="rounded-lg bg-white px-2 py-1.5 border border-slate-100">
                  <div className="text-slate-500">BH Notes</div>
                  <div className="font-semibold text-slate-800">
                    {bhNotes.completionPercentage}%{" "}
                    <span className="font-normal text-slate-400">
                      ({bhNotes.remaining} left)
                    </span>
                  </div>
                </div>
                <div className="rounded-lg bg-white px-2 py-1.5 border border-slate-100">
                  <div className="text-slate-500">PYQs</div>
                  <div className="font-semibold text-slate-800">
                    {pyqs.completed}/{pyqs.total}{" "}
                    <span className="font-normal text-slate-400">
                      ({pyqs.completionPercentage}%)
                    </span>
                  </div>
                </div>
                <div className="rounded-lg bg-white px-2 py-1.5 border border-slate-100">
                  <div className="text-slate-500">VIVA IMPs</div>
                  <div className="font-semibold text-slate-800">
                    {vivaImps.completionPercentage}%
                  </div>
                </div>
                <div className="rounded-lg bg-white px-2 py-1.5 border border-slate-100">
                  <div className="text-slate-500">QBanks</div>
                  <div className="font-semibold text-slate-800">
                    {qbanks.completionPercentage}%
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
