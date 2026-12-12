"use client";

import { useEffect } from "react";
import type { TurnTrace } from "@/lib/agent/trace";
import { ActivityIcon, XIcon } from "@/components/ui/Icons";

interface TraceDrawerProps {
  trace: TurnTrace | null;
  isOpen: boolean;
  onClose: () => void;
}

export function TraceDrawer({ trace, isOpen, onClose }: TraceDrawerProps) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/30 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Developer Trace Drawer"
    >
      <div className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
              <ActivityIcon className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Developer Turn Trace
              </h2>
              <p className="text-[11px] text-slate-500">
                Validated telemetry & tool execution breakdown
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close trace drawer"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 text-xs">
          {!trace ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center text-slate-500">
              Send a message to Bhai to inspect the completed turn trace.
            </div>
          ) : (
            <div className="space-y-4">
              {/* Summary Grid */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] text-slate-500">Model Used</div>
                  <div className="mt-0.5 truncate font-mono text-[11px] font-semibold text-slate-900">
                    {trace.modelUsed}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] text-slate-500">
                    Fallback Triggered
                  </div>
                  <div
                    className={`mt-0.5 font-semibold ${
                      trace.fallbackTriggered
                        ? "text-amber-700"
                        : "text-emerald-700"
                    }`}
                  >
                    {trace.fallbackTriggered ? "Yes (Fallback)" : "No (Primary)"}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] text-slate-500">Total Latency</div>
                  <div className="mt-0.5 font-mono font-semibold text-slate-900">
                    {trace.totalLatencyMs} ms
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] text-slate-500">Cache Status</div>
                  <div className="mt-0.5 font-semibold text-slate-900">
                    {trace.cacheHit ? "Cache Hit" : "Cache Miss"}
                  </div>
                </div>
              </div>

              {/* Token Usage & Estimated Cost */}
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-semibold text-slate-900">
                    Token Usage & Cost Estimate
                  </span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                    Estimate only
                  </span>
                </div>
                {!trace.tokenUsage.available ? (
                  <p className="text-[11px] text-slate-500">
                    Provider token usage metadata was unavailable for this turn.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div>
                      <span className="text-slate-500">Prompt:</span>{" "}
                      <span className="font-mono font-semibold text-slate-900">
                        {trace.tokenUsage.prompt}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500">Completion:</span>{" "}
                      <span className="font-mono font-semibold text-slate-900">
                        {trace.tokenUsage.completion}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500">Total:</span>{" "}
                      <span className="font-mono font-semibold text-slate-900">
                        {trace.tokenUsage.total}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500">Est. Cost:</span>{" "}
                      <span className="font-mono font-semibold text-slate-900">
                        {trace.estimatedCostUsd === null
                          ? "Unavailable"
                          : `$${trace.estimatedCostUsd}`}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Tools Called */}
              <div>
                <div className="mb-2 font-semibold text-slate-900">
                  Tools Executed ({trace.toolsCalled.length})
                </div>
                {trace.toolsCalled.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-500">
                    No backend or specialist tools were called on this turn.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {trace.toolsCalled.map((tool, idx) => (
                      <div
                        key={`${tool.name}-${idx}`}
                        className="rounded-xl border border-slate-200 bg-slate-50 p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-slate-900">
                            {tool.name}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[11px] text-slate-500">
                              {tool.latencyMs}ms
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                tool.ok
                                  ? "bg-emerald-100 text-emerald-700"
                                  : "bg-rose-100 text-rose-700"
                              }`}
                            >
                              {tool.ok ? "OK" : "Failed"}
                            </span>
                          </div>
                        </div>
                        {tool.error && (
                          <div className="mt-1 rounded bg-rose-50 px-2 py-1 text-[11px] text-rose-700">
                            {tool.error}
                          </div>
                        )}
                        <pre className="mt-2 overflow-x-auto rounded-lg bg-white p-2 font-mono text-[10px] text-slate-700 border border-slate-200">
                          {JSON.stringify(tool.args, null, 2)}
                        </pre>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
