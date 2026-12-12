"use client";

import type { Student } from "@/lib/agent/types";
import { SparklesIcon } from "@/components/ui/Icons";

interface StarterPromptsProps {
  student: Student;
  onSelectPrompt: (prompt: string) => void;
  disabled?: boolean;
}

export function StarterPrompts({
  student,
  onSelectPrompt,
  disabled = false,
}: StarterPromptsProps) {
  const primarySubject =
    student.subjects.find((s) => s.isAtkt)?.subjectName ??
    student.subjects[0]?.subjectName ??
    "Operating Systems";

  const prompts = [
    "Plan my next 3 days for Operating Systems",
    `What should I study for ${primarySubject}?`,
    `How much should I study for ${primarySubject}?`,
    `How can I clear my ATKT in ${primarySubject}?`,
    "Where am I weak right now and what should I fix first?",
    `What notes or Kabir packs have I already made for ${primarySubject}?`,
  ];

  return (
    <div className="my-auto py-6">
      <div className="mb-4 text-center">
        <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
          <SparklesIcon className="h-5 w-5" />
        </div>
        <h3 className="text-sm font-semibold text-slate-900">
          Ask Bhai anything about {student.name.split(" ")[0]}&apos;s prep
        </h3>
        <p className="mt-1 text-xs text-slate-500">
          Bhai checks your real progress, weak topics, study plan, and
          consults Pluto, Kabir, Lilic, or Uzi.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {prompts.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={disabled}
            onClick={() => onSelectPrompt(prompt)}
            className="rounded-xl border border-slate-200 bg-white p-3 text-left text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {prompt}
          </button>
        ))}
      </div>
    </div>
  );
}
