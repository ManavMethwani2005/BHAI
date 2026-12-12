"use client";

import { useEffect, useRef } from "react";
import type { ValidatedActionCard } from "@/lib/agent/orchestrator";
import type { TurnTrace } from "@/lib/agent/trace";
import type { Student } from "@/lib/agent/types";
import type { ChatMessageItem } from "@/lib/client/chat-stream";
import { AlertTriangleIcon, RefreshIcon, SparklesIcon } from "@/components/ui/Icons";
import { ChatInput } from "./ChatInput";
import { ChatMessage } from "./ChatMessage";
import { StarterPrompts } from "./StarterPrompts";

interface ChatPanelProps {
  student: Student;
  messages: ChatMessageItem[];
  isStreaming: boolean;
  historyStatus?: "loading" | "loaded" | "error";
  historyError?: string | null;
  onRetryHistory?: () => void;
  onSendMessage: (message: string) => void;
  onStopStreaming: () => void;
  onNewChat: () => void;
  onTriggerAction: (card: ValidatedActionCard) => void;
  onInspectTrace: (trace: TurnTrace) => void;
}

export function ChatPanel({
  student,
  messages,
  isStreaming,
  historyStatus = "loaded",
  historyError = null,
  onRetryHistory,
  onSendMessage,
  onStopStreaming,
  onNewChat,
  onTriggerAction,
  onInspectTrace,
}: ChatPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  return (
    <div className="flex h-full min-h-[540px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-slate-50/40 shadow-xs lg:h-[calc(100vh-120px)]">
      {/* Chat Header */}
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs">
            <SparklesIcon className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Bhai Orchestrator
              </h2>
              <span className="truncate rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                Active: {student.name}
              </span>
            </div>
            <p className="truncate text-xs text-slate-500">
              Grounded study planning, weak-topic diagnostics & specialist
              handoffs
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onNewChat}
          disabled={messages.length === 0 && !isStreaming}
          className="shrink-0 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
        >
          New Chat
        </button>
      </div>

      {/* Messages Area */}
      <div
        ref={scrollRef}
        className="flex flex-1 flex-col gap-4 overflow-y-auto p-4"
        aria-live="polite"
      >
        {messages.length === 0 && historyStatus === "loading" ? (
          <div
            className="my-auto flex flex-col items-center justify-center gap-2 py-10 text-xs text-slate-500"
            role="status"
          >
            <span className="h-5 w-5 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600" />
            <span>Loading chat history...</span>
          </div>
        ) : messages.length === 0 && historyStatus === "error" ? (
          <div className="my-auto mx-auto max-w-sm rounded-2xl border border-rose-200 bg-rose-50/70 p-4 text-center text-xs text-rose-800">
            <div className="mx-auto mb-2 flex h-8 w-8 items-center justify-center rounded-full bg-rose-100 text-rose-600">
              <AlertTriangleIcon className="h-4 w-4" />
            </div>
            <p className="font-medium">
              {historyError || "Could not load saved chat history."}
            </p>
            {onRetryHistory && (
              <button
                type="button"
                onClick={onRetryHistory}
                className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600"
              >
                <RefreshIcon className="h-3.5 w-3.5" />
                Retry
              </button>
            )}
          </div>
        ) : messages.length === 0 ? (
          <StarterPrompts
            student={student}
            onSelectPrompt={onSendMessage}
            disabled={isStreaming}
          />
        ) : (
          messages.map((msg) => (
            <ChatMessage
              key={msg.id}
              message={msg}
              onTriggerAction={onTriggerAction}
              onInspectTrace={onInspectTrace}
            />
          ))
        )}
      </div>

      {/* Input */}
      <ChatInput
        onSend={onSendMessage}
        onStop={onStopStreaming}
        isStreaming={isStreaming}
        studentFirstName={student.name.split(" ")[0]}
      />
    </div>
  );
}
