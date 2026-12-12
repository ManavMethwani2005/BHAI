"use client";

import type { ValidatedActionCard } from "@/lib/agent/orchestrator";
import {
  BookOpenIcon,
  CalendarIcon,
  LayersIcon,
  ScaleIcon,
  TargetIcon,
} from "@/components/ui/Icons";

interface ActionCardProps {
  card: ValidatedActionCard;
  onTriggerAction: (card: ValidatedActionCard) => void;
}

export function ActionCard({ card, onTriggerAction }: ActionCardProps) {
  const icon = (() => {
    switch (card.type) {
      case "SCHEDULE_REVISION":
        return <CalendarIcon className="h-4 w-4 text-emerald-600" />;
      case "OPEN_PLUTO_NOTE":
        return <BookOpenIcon className="h-4 w-4 text-violet-600" />;
      case "OPEN_KABIR_PACK":
        return <LayersIcon className="h-4 w-4 text-indigo-600" />;
      case "START_QUIZ":
        return <TargetIcon className="h-4 w-4 text-blue-600" />;
      case "ASK_UZI_RULE":
        return <ScaleIcon className="h-4 w-4 text-amber-600" />;
    }
  })();

  const statusBadge = (() => {
    switch (card.status) {
      case "persisted":
        return {
          label: "Persisted in Study Plan",
          className: "bg-emerald-100 text-emerald-800",
        };
      case "existing_artifact":
        return {
          label: "Existing Saved Artifact",
          className: "bg-violet-100 text-violet-800",
        };
      case "recommended":
        return {
          label: "Recommended Action",
          className: "bg-blue-100 text-blue-800",
        };
    }
  })();

  const buttonLabel = (() => {
    switch (card.type) {
      case "SCHEDULE_REVISION":
        return "View in Study Plan";
      case "OPEN_PLUTO_NOTE":
        return "Inspect Note Details";
      case "OPEN_KABIR_PACK":
        return "Inspect Pack Details";
      case "START_QUIZ":
        return "Practice with Kabir";
      case "ASK_UZI_RULE":
        return "Ask Uzi Now";
    }
  })();

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2.5 min-w-0">
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100">
            {icon}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-900">
                {card.title}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusBadge.className}`}
              >
                {statusBadge.label}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {card.description}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onTriggerAction(card)}
          className="shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-800"
        >
          {buttonLabel}
        </button>
      </div>
    </div>
  );
}
