"use client";

import type { ValidatedActionCard } from "@/lib/agent/orchestrator";
import type { ChatMessageItem } from "@/lib/client/chat-stream";
import type { TurnTrace } from "@/lib/agent/trace";
import { ActivityIcon, AlertTriangleIcon, SparklesIcon } from "@/components/ui/Icons";
import { ActionCard } from "./ActionCard";
import { ToolActivity } from "./ToolActivity";

interface ChatMessageProps {
  message: ChatMessageItem;
  onTriggerAction: (card: ValidatedActionCard) => void;
  onInspectTrace: (trace: TurnTrace) => void;
}

export function ChatMessage({
  message,
  onTriggerAction,
  onInspectTrace,
}: ChatMessageProps) {
  const isUser = message.role === "user";

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-indigo-600 px-4 py-2.5 text-sm text-white shadow-xs">
          <p className="whitespace-pre-wrap break-words">{message.content}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-2.5">
      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-100">
        <SparklesIcon className="h-3.5 w-3.5" />
      </div>

      <div className="min-w-0 flex-1 space-y-2.5">
        <div className="rounded-2xl rounded-tl-sm border border-slate-200 bg-white p-3.5 text-sm text-slate-800 shadow-xs">
          <ToolActivity
            activities={message.toolActivities}
            handoffs={message.handoffs}
          />

          {message.content ? (
            <div className="whitespace-pre-wrap break-words leading-relaxed">
              {message.content}
            </div>
          ) : message.isStreaming ? (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-500" />
              <span>Bhai is thinking...</span>
            </div>
          ) : null}

          {message.error && (
            <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              <AlertTriangleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{message.error}</span>
            </div>
          )}

          {message.trace && (
            <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] text-slate-400">
              <span>
                {message.trace.modelUsed} • {message.trace.totalLatencyMs}ms
                {message.trace.fallbackTriggered ? " • Fallback" : ""}
              </span>
              <button
                type="button"
                onClick={() => onInspectTrace(message.trace!)}
                className="inline-flex items-center gap-1 font-medium text-indigo-600 hover:text-indigo-800"
              >
                <ActivityIcon className="h-3 w-3" />
                View Trace
              </button>
            </div>
          )}
        </div>

        {message.actionCards && message.actionCards.length > 0 && (
          <div className="space-y-2">
            {message.actionCards.map((card, idx) => (
              <ActionCard
                key={`${card.type}-${idx}`}
                card={card}
                onTriggerAction={onTriggerAction}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
