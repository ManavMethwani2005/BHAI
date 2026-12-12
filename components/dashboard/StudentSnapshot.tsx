"use client";

import type { Student } from "@/lib/agent/types";
import { RefreshIcon } from "@/components/ui/Icons";
import { ArtifactsPanel } from "./ArtifactsPanel";
import { ProgressCard } from "./ProgressCard";
import { StudyPlan } from "./StudyPlan";
import { WeakTopics } from "./WeakTopics";

interface StudentSnapshotProps {
  student: Student;
  onResetState: () => void;
  isResetting?: boolean;
}

export function StudentSnapshot({
  student,
  onResetState,
  isResetting = false,
}: StudentSnapshotProps) {
  return (
    <div className="space-y-4">
      {/* Student Profile Header Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900">
                {student.name}
              </h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  student.status === "At-risk student"
                    ? "bg-amber-100 text-amber-800"
                    : "bg-indigo-100 text-indigo-800"
                }`}
              >
                {student.status}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-600">
              Semester {student.semester} • {student.branch} •{" "}
              {student.university}
            </p>
          </div>

          <button
            type="button"
            onClick={onResetState}
            disabled={isResetting}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshIcon
              className={`h-3.5 w-3.5 ${isResetting ? "animate-spin" : ""}`}
            />
            {isResetting ? "Resetting..." : "Reset Demo State"}
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="font-medium text-slate-500">ATKT Status:</span>
          {student.atktSubjects.length === 0 ? (
            <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700">
              No active ATKTs
            </span>
          ) : (
            student.atktSubjects.map((subj) => (
              <span
                key={subj}
                className="rounded-md bg-rose-50 px-2 py-0.5 font-medium text-rose-700"
              >
                {subj}
              </span>
            ))
          )}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="font-medium text-slate-500">Subjects:</span>
          {student.subjects.map((s) => (
            <span
              key={s.subjectId}
              className="rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700"
            >
              {s.subjectName}
            </span>
          ))}
        </div>
      </section>

      <ProgressCard student={student} />
      <WeakTopics student={student} />
      <StudyPlan student={student} />
      <ArtifactsPanel student={student} />
    </div>
  );
}
