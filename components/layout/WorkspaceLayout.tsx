"use client";

import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import type { ValidatedActionCard } from "@/lib/agent/orchestrator";
import type { TurnTrace } from "@/lib/agent/trace";
import type { Student } from "@/lib/agent/types";
import {
  type ChatMessageItem,
  streamBhaiChat,
} from "@/lib/client/chat-stream";
import { ChatPanel } from "@/components/chat/ChatPanel";
import { StudentSnapshot } from "@/components/dashboard/StudentSnapshot";
import { TraceDrawer } from "@/components/developer/TraceDrawer";
import { PersonaSwitcher } from "@/components/persona/PersonaSwitcher";
import { ActivityIcon, SparklesIcon, XIcon } from "@/components/ui/Icons";

const STORAGE_KEY = "bhai_active_student_id";

interface WorkspaceLayoutProps {
  initialStudents: Student[];
}

export function WorkspaceLayout({ initialStudents }: WorkspaceLayoutProps) {
  const defaultStudentId = initialStudents[0]?.studentId ?? "rohan";
  const [students, setStudents] = useState<Student[]>(initialStudents);

  const subscribePersona = useCallback((onStoreChange: () => void) => {
    window.addEventListener("storage", onStoreChange);
    window.addEventListener("bhai-persona-change", onStoreChange);
    return () => {
      window.removeEventListener("storage", onStoreChange);
      window.removeEventListener("bhai-persona-change", onStoreChange);
    };
  }, []);

  const getPersonaSnapshot = useCallback(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved && initialStudents.some((s) => s.studentId === saved)) {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return defaultStudentId;
  }, [defaultStudentId, initialStudents]);

  const activeStudentId = useSyncExternalStore(
    subscribePersona,
    getPersonaSnapshot,
    () => defaultStudentId
  );

  const [chatsByStudent, setChatsByStudent] = useState<
    Record<string, ChatMessageItem[]>
  >({});
  const [isStreaming, setIsStreaming] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [simulateFailure, setSimulateFailure] = useState(false);
  const [activeTrace, setActiveTrace] = useState<TurnTrace | null>(null);
  const [isTraceOpen, setIsTraceOpen] = useState(false);
  const [inspectedCard, setInspectedCard] =
    useState<ValidatedActionCard | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);

  const activeStudent =
    students.find((s) => s.studentId === activeStudentId) ?? students[0];
  const activeMessages = chatsByStudent[activeStudent.studentId] ?? [];

  const refreshStudent = useCallback(async (studentId: string) => {
    try {
      const res = await fetch(
        `/api/bhai/student?studentId=${encodeURIComponent(studentId)}`,
        { cache: "no-store" }
      );
      if (!res.ok) return;
      const data = (await res.json()) as { student?: Student };
      if (data.student) {
        setStudents((prev) =>
          prev.map((s) => (s.studentId === studentId ? data.student! : s))
        );
      }
    } catch {
      // keep existing snapshot on transient network error
    }
  }, []);

  const handleSelectStudent = (nextId: string) => {
    if (nextId === activeStudentId) return;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsStreaming(false);
    setBannerError(null);
    try {
      window.localStorage.setItem(STORAGE_KEY, nextId);
      window.dispatchEvent(new Event("bhai-persona-change"));
    } catch {
      // ignore storage errors
    }
    void refreshStudent(nextId);
  };

  const handleStopStreaming = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsStreaming(false);
  };

  const handleNewChat = () => {
    handleStopStreaming();
    setChatsByStudent((prev) => ({
      ...prev,
      [activeStudent.studentId]: [],
    }));
    setActiveTrace(null);
    setBannerError(null);
  };

  const handleResetState = async () => {
    if (isResetting) return;
    setIsResetting(true);
    setBannerError(null);
    try {
      const res = await fetch("/api/bhai/reset", { method: "POST" });
      if (!res.ok) {
        let message = "Failed to reset demo state.";
        try {
          const errJson = (await res.json()) as {
            error?: { message?: string };
          };
          if (errJson.error?.message) message = errJson.error.message;
        } catch {
          // ignore
        }
        throw new Error(message);
      }
      const data = (await res.json()) as { students?: Student[] };
      if (data.students) {
        setStudents(data.students);
      }
    } catch (error) {
      setBannerError(
        error instanceof Error ? error.message : "Failed to reset demo state."
      );
    } finally {
      setIsResetting(false);
    }
  };

  const handleSendMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || isStreaming) return;

    const targetStudentId = activeStudent.studentId;
    const priorMessages = (chatsByStudent[targetStudentId] ?? []).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const userMsgId = `user-${Date.now()}`;
    const assistantMsgId = `assistant-${Date.now() + 1}`;

    const userMessage: ChatMessageItem = {
      id: userMsgId,
      role: "user",
      content: trimmed,
    };

    const placeholderAssistant: ChatMessageItem = {
      id: assistantMsgId,
      role: "assistant",
      content: "",
      toolActivities: [],
      handoffs: [],
      actionCards: [],
      isStreaming: true,
    };

    setBannerError(null);
    setChatsByStudent((prev) => ({
      ...prev,
      [targetStudentId]: [
        ...(prev[targetStudentId] ?? []),
        userMessage,
        placeholderAssistant,
      ],
    }));

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsStreaming(true);

    const updateAssistant = (
      updater: (msg: ChatMessageItem) => ChatMessageItem
    ) => {
      setChatsByStudent((prev) => ({
        ...prev,
        [targetStudentId]: (prev[targetStudentId] ?? []).map((m) =>
          m.id === assistantMsgId ? updater(m) : m
        ),
      }));
    };

    try {
      const { hadMutation } = await streamBhaiChat({
        studentId: targetStudentId,
        message: trimmed,
        messages: priorMessages,
        simulateFailure,
        signal: controller.signal,
        callbacks: {
          onTextDelta: (delta) => {
            updateAssistant((m) => ({
              ...m,
              content: m.content + delta,
            }));
          },
          onToolUpdate: (tool) => {
            updateAssistant((m) => {
              const existing = m.toolActivities ?? [];
              const idx = existing.findIndex((t) => t.id === tool.id);
              const next =
                idx === -1
                  ? [...existing, tool]
                  : existing.map((t, i) => (i === idx ? tool : t));
              return { ...m, toolActivities: next };
            });
          },
          onHandoff: (handoff) => {
            updateAssistant((m) => ({
              ...m,
              handoffs: [...(m.handoffs ?? []), handoff],
            }));
          },
          onActionCards: (cards) => {
            updateAssistant((m) => ({
              ...m,
              actionCards: cards,
            }));
          },
          onTrace: (trace) => {
            setActiveTrace(trace);
            updateAssistant((m) => ({
              ...m,
              trace,
            }));
          },
          onError: (errMessage) => {
            updateAssistant((m) => ({
              ...m,
              error: errMessage,
            }));
          },
        },
      });

      if (hadMutation) {
        await refreshStudent(targetStudentId);
      }
    } catch (error) {
      if (controller.signal.aborted) {
        updateAssistant((m) => ({
          ...m,
          error: m.content ? undefined : "Request stopped.",
        }));
      } else {
        const msg =
          error instanceof Error ? error.message : "Failed to reach Bhai.";
        updateAssistant((m) => ({
          ...m,
          error: msg,
        }));
      }
    } finally {
      updateAssistant((m) => ({
        ...m,
        isStreaming: false,
      }));
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setIsStreaming(false);
      }
    }
  };

  const handleTriggerAction = (card: ValidatedActionCard) => {
    if (card.type === "SCHEDULE_REVISION") {
      document
        .getElementById("study-plan-section")
        ?.scrollIntoView({ behavior: "smooth" });
      return;
    }

    if (card.type === "OPEN_PLUTO_NOTE" || card.type === "OPEN_KABIR_PACK") {
      setInspectedCard(card);
      return;
    }

    if (card.type === "START_QUIZ") {
      const subject = String(card.payload.subjectName ?? "my weak subject");
      const moduleName = String(card.payload.module ?? "the weak module");
      void handleSendMessage(
        `Consult Kabir to generate a practice QBank for ${subject} (${moduleName}).`
      );
      return;
    }

    if (card.type === "ASK_UZI_RULE") {
      const topic = String(card.payload.topic ?? "ATKT rules");
      const question = card.payload.question
        ? String(card.payload.question)
        : `Explain ${topic} for ${activeStudent.university}.`;
      void handleSendMessage(`Ask Uzi: ${question}`);
    }
  };

  const latestTrace =
    activeTrace ??
    [...activeMessages].reverse().find((m) => m.trace)?.trace ??
    null;

  return (
    <div className="min-h-screen overflow-x-hidden bg-slate-50 text-slate-900">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-600 text-white">
              <SparklesIcon className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight text-slate-900">
                Bhai
              </h1>
              <p className="text-[11px] text-slate-500">
                The Agentic Study Orchestrator
              </p>
            </div>
          </div>

          <PersonaSwitcher
            students={students}
            activeStudentId={activeStudent.studentId}
            onSelectStudent={handleSelectStudent}
          />

          <div className="flex items-center gap-2">
            <label className="hidden items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 sm:inline-flex">
              <input
                type="checkbox"
                checked={simulateFailure}
                onChange={(e) => setSimulateFailure(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              Simulate Fallback
            </label>

            <button
              type="button"
              onClick={() => setIsTraceOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-2xs transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-800"
            >
              <ActivityIcon className="h-3.5 w-3.5 text-indigo-600" />
              Developer Trace
            </button>
          </div>
        </div>
      </header>

      {bannerError && (
        <div className="mx-auto max-w-7xl px-4 pt-3 sm:px-6">
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700">
            {bannerError}
          </div>
        </div>
      )}

      {/* Two-Column Main Workspace */}
      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-5 px-4 py-5 sm:px-6 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-7">
          <ChatPanel
            student={activeStudent}
            messages={activeMessages}
            isStreaming={isStreaming}
            onSendMessage={(msg) => void handleSendMessage(msg)}
            onStopStreaming={handleStopStreaming}
            onNewChat={handleNewChat}
            onTriggerAction={handleTriggerAction}
            onInspectTrace={(trace) => {
              setActiveTrace(trace);
              setIsTraceOpen(true);
            }}
          />
        </div>

        <div className="min-w-0 lg:col-span-5">
          <StudentSnapshot
            student={activeStudent}
            onResetState={() => void handleResetState()}
            isResetting={isResetting}
          />
        </div>
      </main>

      {/* Developer Trace Drawer */}
      <TraceDrawer
        trace={latestTrace}
        isOpen={isTraceOpen}
        onClose={() => setIsTraceOpen(false)}
      />

      {/* Informational Artifact Inspection Modal */}
      {inspectedCard && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-800">
                  Existing Saved Artifact
                </span>
                <h3 className="mt-1.5 text-sm font-semibold text-slate-900">
                  {inspectedCard.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setInspectedCard(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-600">
              Verified record from {activeStudent.name}&apos;s saved artifacts:
            </p>
            <pre className="mt-3 overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-700">
              {JSON.stringify(inspectedCard.payload, null, 2)}
            </pre>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setInspectedCard(null)}
                className="rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
