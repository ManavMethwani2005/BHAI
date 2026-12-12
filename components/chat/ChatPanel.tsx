"use client";

import { useEffect, useRef } from "react";
import type { ValidatedActionCard } from "@/lib/agent/orchestrator";
import type { TurnTrace } from "@/lib/agent/trace";
import type { Student } from "@/lib/agent/types";
import type { ChatMessageItem } from "@/lib/client/chat-stream";
import { SparklesIcon } from "@/components/ui/Icons";
import { ChatInput } from "./ChatInput";
import { ChatMessage } from "./ChatMessage";
import { StarterPrompts } from "./StarterPrompts";

interface ChatPanelProps {
  student: Student;
  messages: ChatMessageItem[];
  isStreaming: boolean;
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
          className="shrink-0 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          New Chat
        </button>
      </div>

      {/* Messages Area */}
      <div
        ref={scrollRef}
        className="flex flex-1 flex-col gap-4 overflow-y-auto p-4"
      >
        {messages.length === 0 ? (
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
