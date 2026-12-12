"use client";

import type { Student } from "@/lib/agent/types";

interface PersonaSwitcherProps {
  students: Student[];
  activeStudentId: string;
  onSelectStudent: (studentId: string) => void;
  disabled?: boolean;
}

export function PersonaSwitcher({
  students,
  activeStudentId,
  onSelectStudent,
  disabled = false,
}: PersonaSwitcherProps) {
  return (
    <div
      className="flex flex-wrap items-center gap-2"
      role="tablist"
      aria-label="Student Persona Switcher"
    >
      {students.map((student) => {
        const isActive = student.studentId === activeStudentId;
        const atktCount = student.atktSubjects.length;

        return (
          <button
            key={student.studentId}
            type="button"
            role="tab"
            aria-selected={isActive}
            disabled={disabled}
            onClick={() => onSelectStudent(student.studentId)}
            className={`group flex items-center gap-2 rounded-xl border px-3 py-1.5 text-left text-xs font-medium transition-all ${
              isActive
                ? "border-indigo-600 bg-indigo-50 text-indigo-900 shadow-xs"
                : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
            } disabled:cursor-not-allowed disabled:opacity-60`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                isActive ? "bg-indigo-600" : "bg-slate-300 group-hover:bg-slate-400"
              }`}
            />
            <span>{student.name}</span>
            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
              Sem {student.semester}
            </span>
            {atktCount > 0 && (
              <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                {atktCount} ATKT
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
