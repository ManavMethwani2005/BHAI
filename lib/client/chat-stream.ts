import type { ValidatedActionCard } from "@/lib/agent/orchestrator";
import type { HandoffEvent } from "@/lib/agent/specialists";
import type { TurnTrace } from "@/lib/agent/trace";

export type ToolActivityStatus = "running" | "completed" | "failed";

export interface ToolActivityItem {
  id: string;
  toolName: string;
  label: string;
  status: ToolActivityStatus;
  error?: string;
}

export interface ChatMessageItem {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolActivities?: ToolActivityItem[];
  handoffs?: HandoffEvent[];
  actionCards?: ValidatedActionCard[];
  trace?: TurnTrace;
  error?: string;
  isStreaming?: boolean;
}

const TOOL_LABELS: Record<string, string> = {
  get_student_progress: "Retrieving student progress",
  get_weak_topics: "Checking weak topics",
  get_agent_artifacts: "Reviewing saved agent artifacts",
  get_study_plan: "Checking study plan & exams",
  mutate_study_plan_or_recommend_action: "Updating study plan & actions",
  consult_kabir: "Consulting Kabir",
  consult_lilic: "Consulting Lilic",
  consult_uzi: "Checking university rules with Uzi",
};

export function getToolDisplayLabel(toolName: string): string {
  return TOOL_LABELS[toolName] ?? toolName;
}

export interface StreamChatCallbacks {
  onTextDelta: (delta: string) => void;
  onToolUpdate: (tool: ToolActivityItem) => void;
  onHandoff: (handoff: HandoffEvent) => void;
  onActionCards: (cards: ValidatedActionCard[]) => void;
  onTrace: (trace: TurnTrace) => void;
  onError: (message: string) => void;
}

export async function streamBhaiChat(params: {
  studentId: string;
  message: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  userMessageId?: string;
  assistantMessageId?: string;
  simulateFailure?: boolean;
  signal: AbortSignal;
  callbacks: StreamChatCallbacks;
}): Promise<{ hadMutation: boolean }> {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      studentId: params.studentId,
      message: params.message,
      messages: params.messages,
      ...(params.userMessageId ? { userMessageId: params.userMessageId } : {}),
      ...(params.assistantMessageId
        ? { assistantMessageId: params.assistantMessageId }
        : {}),
      ...(params.simulateFailure ? { simulateFailure: true } : {}),
    }),
    signal: params.signal,
  });

  if (!response.ok) {
    let errorMessage = `Request failed (${response.status})`;
    try {
      const json = (await response.json()) as {
        error?: { message?: string };
      };
      if (json.error?.message) {
        errorMessage = json.error.message;
      }
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(errorMessage);
  }

  if (!response.body) {
    throw new Error("Empty response stream from server.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let hadMutation = false;
  const toolNamesById = new Map<string, string>();

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === "[DONE]") return;

    let chunk: Record<string, unknown>;
    try {
      chunk = JSON.parse(payload) as Record<string, unknown>;
    } catch {
      return;
    }

    const type = typeof chunk.type === "string" ? chunk.type : "";

    if (type === "text-delta" && typeof chunk.delta === "string") {
      params.callbacks.onTextDelta(chunk.delta);
      return;
    }

    if (
      (type === "tool-input-start" || type === "tool-input-available") &&
      typeof chunk.toolCallId === "string" &&
      typeof chunk.toolName === "string"
    ) {
      toolNamesById.set(chunk.toolCallId, chunk.toolName);
      params.callbacks.onToolUpdate({
        id: chunk.toolCallId,
        toolName: chunk.toolName,
        label: getToolDisplayLabel(chunk.toolName),
        status: "running",
      });
      return;
    }

    if (
      type === "tool-output-available" &&
      typeof chunk.toolCallId === "string"
    ) {
      const toolName = toolNamesById.get(chunk.toolCallId) ?? "tool";
      if (
        toolName === "mutate_study_plan_or_recommend_action" ||
        toolName === "consult_kabir"
      ) {
        hadMutation = true;
      }
      params.callbacks.onToolUpdate({
        id: chunk.toolCallId,
        toolName,
        label: getToolDisplayLabel(toolName),
        status: "completed",
      });
      return;
    }

    if (
      type === "tool-output-error" &&
      typeof chunk.toolCallId === "string"
    ) {
      const toolName = toolNamesById.get(chunk.toolCallId) ?? "tool";
      params.callbacks.onToolUpdate({
        id: chunk.toolCallId,
        toolName,
        label: getToolDisplayLabel(toolName),
        status: "failed",
        error:
          typeof chunk.errorText === "string" ? chunk.errorText : "Tool failed",
      });
      return;
    }

    if (type === "data-handoff" && chunk.data) {
      params.callbacks.onHandoff(chunk.data as HandoffEvent);
      return;
    }

    if (type === "data-action-cards" && Array.isArray(chunk.data)) {
      params.callbacks.onActionCards(chunk.data as ValidatedActionCard[]);
      return;
    }

    if (type === "data-trace" && chunk.data) {
      params.callbacks.onTrace(chunk.data as TurnTrace);
      return;
    }

    if (type === "error") {
      const errText =
        typeof chunk.errorText === "string"
          ? chunk.errorText
          : "An error occurred while streaming.";
      params.callbacks.onError(errText);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      processLine(line);
    }
  }

  if (buffer.trim()) {
    processLine(buffer);
  }

  return { hadMutation };
}
