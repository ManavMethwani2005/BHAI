"use client";

import type { HandoffEvent } from "@/lib/agent/specialists";
import type { ToolActivityItem } from "@/lib/client/chat-stream";
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  SparklesIcon,
} from "@/components/ui/Icons";

interface ToolActivityProps {
  activities?: ToolActivityItem[];
  handoffs?: HandoffEvent[];
}

export function ToolActivity({
  activities = [],
  handoffs = [],
}: ToolActivityProps) {
  if (activities.length === 0 && handoffs.length === 0) {
    return null;
  }

  return (
    <div className="mb-2.5 space-y-1.5">
      {handoffs.map((handoff) => (
        <div
          key={handoff.id}
          className="flex items-center gap-2 rounded-lg border border-violet-200 bg-violet-50/70 px-2.5 py-1.5 text-[11px] text-violet-900"
        >
          <SparklesIcon className="h-3.5 w-3.5 shrink-0 text-violet-600" />
          <span className="font-medium">{handoff.message}</span>
        </div>
      ))}

      {activities.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {activities.map((item) => {
            const isRunning = item.status === "running";
            const isFailed = item.status === "failed";

            return (
              <div
                key={item.id}
                title={item.error}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                  isFailed
                    ? "border-rose-200 bg-rose-50 text-rose-700"
                    : isRunning
                      ? "border-indigo-200 bg-indigo-50 text-indigo-700"
                      : "border-emerald-200 bg-emerald-50 text-emerald-700"
                }`}
              >
                {isRunning && (
                  <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-600" />
                )}
                {item.status === "completed" && (
                  <CheckCircleIcon className="h-3 w-3 text-emerald-600" />
                )}
                {isFailed && (
                  <AlertTriangleIcon className="h-3 w-3 text-rose-600" />
                )}
                <span>{item.label}</span>
                <span className="text-[10px] opacity-75 capitalize">
                  ({item.status})
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
