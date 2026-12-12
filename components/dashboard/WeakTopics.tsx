"use client";

import type { Student } from "@/lib/agent/types";
import { AlertTriangleIcon } from "@/components/ui/Icons";

interface WeakTopicsProps {
  student: Student;
}

interface WeakModuleRow {
  key: string;
  subjectName: string;
  moduleName: string;
  quizPct: number | null;
  labPct: number | null;
  combinedPct: number;
}

export function WeakTopics({ student }: WeakTopicsProps) {
  const rows: WeakModuleRow[] = [];

  for (const sub of student.subjects) {
    for (const mod of sub.modules) {
      const quiz = sub.performance.quizScores.find(
        (q) => q.moduleNumber === mod.moduleNumber
      );
      const lab = sub.performance.labScores.find(
        (l) => l.moduleNumber === mod.moduleNumber
      );
      if (!quiz && !lab) continue;

      const quizPct = quiz
        ? Math.round((quiz.score / quiz.maxScore) * 100)
        : null;
      const labPct = lab ? Math.round((lab.score / lab.maxScore) * 100) : null;

      const scores = [quizPct, labPct].filter((v): v is number => v !== null);
      const combinedPct = Math.round(
        scores.reduce((a, b) => a + b, 0) / scores.length
      );

      if (combinedPct < 60) {
        rows.push({
          key: `${sub.subjectId}-${mod.moduleNumber}`,
          subjectName: sub.subjectName,
          moduleName: mod.moduleName,
          quizPct,
          labPct,
          combinedPct,
        });
      }
    }
  }

  rows.sort((a, b) => a.combinedPct - b.combinedPct);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
            <AlertTriangleIcon className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Weak Topics & Focus Areas
            </h3>
            <p className="text-xs text-slate-500">
              Modules scoring below 60% (critical &lt; 50%)
            </p>
          </div>
        </div>
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
          {rows.length} flagged
        </span>
      </div>

      {rows.length === 0 ? (
        <p className="mt-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-500">
          No weak modules below 60% found for this student.
        </p>
      ) : (
        <div className="mt-3 space-y-2">
          {rows.map((row) => {
            const isCritical = row.combinedPct < 50;
            return (
              <div
                key={row.key}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-slate-900">
                    {row.moduleName}
                  </div>
                  <div className="truncate text-[11px] text-slate-500">
                    {row.subjectName}
                    {row.quizPct !== null ? ` • Quiz ${row.quizPct}%` : ""}
                    {row.labPct !== null ? ` • Lab ${row.labPct}%` : ""}
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                    isCritical
                      ? "bg-rose-100 text-rose-700"
                      : "bg-amber-100 text-amber-800"
                  }`}
                >
                  {row.combinedPct}%
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
