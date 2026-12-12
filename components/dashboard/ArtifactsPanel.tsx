"use client";

import type { Student } from "@/lib/agent/types";
import { LayersIcon } from "@/components/ui/Icons";

interface ArtifactsPanelProps {
  student: Student;
}

export function ArtifactsPanel({ student }: ArtifactsPanelProps) {
  const plutoNotes = student.subjects.flatMap((s) => s.savedArtifacts.plutoNotes);
  const kabirPacks = student.subjects.flatMap((s) => s.savedArtifacts.kabirPacks);
  const lilicDoubts = student.subjects.flatMap((s) => s.savedArtifacts.lilicDoubts);
  const total = plutoNotes.length + kabirPacks.length + lilicDoubts.length;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-50 text-violet-600">
            <LayersIcon className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Saved Agent Artifacts
            </h3>
            <p className="text-xs text-slate-500">
              Pluto notes, Kabir packs, and Lilic doubts
            </p>
          </div>
        </div>
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
          {total} saved
        </span>
      </div>

      {total === 0 ? (
        <p className="mt-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-500">
          No saved Pluto, Kabir, or Lilic artifacts yet. Ask Bhai to generate a
          Kabir pack or explain a concept with Lilic.
        </p>
      ) : (
        <div className="mt-3 space-y-3 text-xs">
          {plutoNotes.length > 0 && (
            <div>
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Pluto Notes ({plutoNotes.length})
              </div>
              <div className="space-y-1.5">
                {plutoNotes.map((note) => (
                  <div
                    key={note.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-slate-900">
                        {note.title}
                      </div>
                      <div className="truncate text-[11px] text-slate-500">
                        {note.subjectName}
                        {note.moduleName ? ` • ${note.moduleName}` : ""}
                      </div>
                    </div>
                    <span className="shrink-0 text-[11px] text-slate-400">
                      {note.savedAt}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {kabirPacks.length > 0 && (
            <div>
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Kabir Packs ({kabirPacks.length})
              </div>
              <div className="space-y-1.5">
                {kabirPacks.map((pack) => (
                  <div
                    key={pack.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-slate-900">
                        {pack.title}
                      </div>
                      <div className="truncate text-[11px] text-slate-500">
                        {pack.subjectName} • {pack.type.replace("_", " ")}
                      </div>
                    </div>
                    <span className="shrink-0 text-[11px] text-slate-400">
                      {pack.savedAt}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {lilicDoubts.length > 0 && (
            <div>
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Lilic Doubts ({lilicDoubts.length})
              </div>
              <div className="space-y-1.5">
                {lilicDoubts.map((doubt) => (
                  <div
                    key={doubt.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-slate-900">
                        {doubt.title}
                      </div>
                      <div className="truncate text-[11px] text-slate-500">
                        {doubt.subjectName}
                      </div>
                    </div>
                    <span className="shrink-0 text-[11px] text-slate-400">
                      {doubt.savedAt}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
