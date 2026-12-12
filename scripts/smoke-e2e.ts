process.env.BHAI_USE_JSON_DB = "true";
import assert from "node:assert/strict";
import {
  DELETE as chatHistoryDelete,
  GET as chatHistoryGet,
} from "../app/api/bhai/chat-history/route";
import { POST as resetPost } from "../app/api/bhai/reset/route";
import { GET as studentGet } from "../app/api/bhai/student/route";
import { POST as chatPost } from "../app/api/chat/route";
import { appendChatMessage, clearChatHistory, resetState } from "../lib/agent/db";
import {
  mutate_study_plan_or_recommend_action,
} from "../lib/agent/tools";
import {
  streamBhaiChat,
  type ToolActivityItem,
} from "../lib/client/chat-stream";

async function runE2eIntegrationTests() {
  console.log("Running Phase 8 E2E integration & security tests...\n");

  await resetState();

  // 1. GET /api/bhai/student (all 3 personas)
  const allRes = await studentGet(
    new Request("http://localhost:3000/api/bhai/student")
  );
  assert.equal(allRes.status, 200);
  const allJson = (await allRes.json()) as {
    students: Array<{ studentId: string }>;
  };
  assert.deepEqual(
    allJson.students.map((s) => s.studentId),
    ["rohan", "priya", "arjun"]
  );
  console.log("[PASS] 1. GET /api/bhai/student returned all 3 personas");

  // 2. GET /api/bhai/student?studentId=rohan & unknown student
  const rohanRes = await studentGet(
    new Request("http://localhost:3000/api/bhai/student?studentId=rohan")
  );
  assert.equal(rohanRes.status, 200);

  const badStudentRes = await studentGet(
    new Request("http://localhost:3000/api/bhai/student?studentId=../../etc/passwd")
  );
  assert.equal(badStudentRes.status, 404);
  const badStudentJson = (await badStudentRes.json()) as {
    error: { code: string };
  };
  assert.equal(badStudentJson.error.code, "STUDENT_NOT_FOUND");
  console.log("[PASS] 2. Student route rejects invalid/path-like studentId with 404");

  // 3. Persona isolation: mutate Rohan, verify Priya & Arjun unaffected, then reset
  await mutate_study_plan_or_recommend_action.execute(
    {
      studentId: "rohan",
      action: {
        type: "SCHEDULE_REVISION",
        subject: "OS",
        module: "Deadlocks",
        taskTitle: "Rohan Isolated Task",
        scheduledDate: "2026-12-13",
        durationMinutes: 60,
        priority: "high",
      },
    },
    { toolCallId: "e2e-mut", messages: [], context: {} }
  );

  const priyaRes = await studentGet(
    new Request("http://localhost:3000/api/bhai/student?studentId=priya")
  );
  const priyaJson = (await priyaRes.json()) as {
    student: { studyPlan: Array<{ title: string }> };
  };
  assert.ok(
    !priyaJson.student.studyPlan.some((t) => t.title === "Rohan Isolated Task"),
    "Priya's study plan must remain isolated from Rohan's mutation"
  );

  const resetOkRes = await resetPost();
  assert.equal(resetOkRes.status, 200);
  const rohanAfterResetRes = await studentGet(
    new Request("http://localhost:3000/api/bhai/student?studentId=rohan")
  );
  const rohanAfterResetJson = (await rohanAfterResetRes.json()) as {
    student: { studyPlan: Array<{ title: string }> };
  };
  assert.ok(
    !rohanAfterResetJson.student.studyPlan.some(
      (t) => t.title === "Rohan Isolated Task"
    ),
    "Reset must restore Rohan's original study plan"
  );
  console.log("[PASS] 3. Persona isolation & reset persistence verified");

  // 4. Security: POST /api/bhai/reset blocked in production unless ALLOW_DEMO_RESET=true
  const prevEnv = process.env.NODE_ENV;
  (process.env as Record<string, string | undefined>).NODE_ENV = "production";
  try {
    const blockedReset = await resetPost();
    assert.equal(blockedReset.status, 403);
    const blockedJson = (await blockedReset.json()) as {
      error: { code: string };
    };
    assert.equal(blockedJson.error.code, "DEMO_RESET_DISABLED");
  } finally {
    (process.env as Record<string, string | undefined>).NODE_ENV = prevEnv;
  }
  console.log("[PASS] 4. POST /api/bhai/reset returns 403 DEMO_RESET_DISABLED in production");

  // 5. Security: POST /api/chat validates JSON & studentId before streaming
  const invalidJsonRes = await chatPost(
    new Request("http://localhost:3000/api/chat", {
      method: "POST",
      body: "{bad-json",
    })
  );
  assert.equal(invalidJsonRes.status, 400);

  const missingKeyRes = await chatPost(
    new Request("http://localhost:3000/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ studentId: "rohan", message: "Hi Bhai" }),
    })
  );
  // Without OPENROUTER_API_KEY, route returns clean 500 JSON error without stack traces
  if (!process.env.OPENROUTER_API_KEY?.trim()) {
    assert.equal(missingKeyRes.status, 500);
    const errBody = (await missingKeyRes.json()) as {
      error: { code: string; message: string };
    };
    assert.equal(errBody.error.code, "MISSING_OPENROUTER_API_KEY");
  }
  console.log("[PASS] 5. POST /api/chat pre-stream validation & clean error responses verified");

  // 6. Client SSE parser (streamBhaiChat): partial chunks, multiple events, malformed lines, tools, handoffs, cards, trace
  const originalFetch = globalThis.fetch;
  const sseChunks = [
    'data: {"type":"tool-input-start","toolCallId":"tc-1","toolName":"get_student_progress"}\n\n',
    'data: {"type":"tool-output-available","toolCallId":"tc-1"}\n',
    'data: {"type":"tool-input-start","toolCallId":"tc-2","toolName":"mutate_study_plan_or_recommend_action"}\n',
    'data: {"type":"tool-output-available","toolCallId":"tc-2"}\n\n',
    'data: {MALFORMED_SSE_JSON}\n\n',
    'data: {"type":"data-handoff","data":{"id":"h1","specialist":"uzi","reason":"ATKT","message":"Consulting Uzi...","timestamp":"2026-12-12T00:00:00Z","status":"completed"}}\n',
    'data: {"type":"text-delta","delta":"Hello "}\ndata: {"type":"text-delta","delta":"Rohan!"}\n\n',
    'data: {"type":"data-action-cards","data":[{"type":"SCHEDULE_REVISION","title":"Scheduled: OS","description":"Saved","status":"persisted","payload":{"taskId":"t1"}}]}\n\n',
    'data: {"type":"data-trace","data":{"toolsCalled":[],"totalLatencyMs":42,"tokenUsage":{"prompt":10,"completion":5,"total":15,"available":true},"estimatedCostUsd":0,"isCostEstimate":true,"fallbackTriggered":false,"modelUsed":"openai/gpt-4o-mini","cacheHit":false}}\n\n',
  ];

  // Split intentionally mid-JSON to verify partial chunk buffering
  const fullPayload = sseChunks.join("");
  const mid = Math.floor(fullPayload.length / 2);
  const encoder = new TextEncoder();

  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(fullPayload.slice(0, mid)));
          controller.enqueue(encoder.encode(fullPayload.slice(mid)));
          controller.close();
        },
      }),
      { status: 200 }
    );

  try {
    let text = "";
    const tools: ToolActivityItem[] = [];
    let handoffCount = 0;
    let cardCount = 0;
    let traceModel = "";

    const { hadMutation } = await streamBhaiChat({
      studentId: "rohan",
      message: "Test stream",
      messages: [],
      signal: new AbortController().signal,
      callbacks: {
        onTextDelta: (d) => {
          text += d;
        },
        onToolUpdate: (t) => {
          const idx = tools.findIndex((x) => x.id === t.id);
          if (idx === -1) tools.push(t);
          else tools[idx] = t;
        },
        onHandoff: () => {
          handoffCount += 1;
        },
        onActionCards: (cards) => {
          cardCount = cards.length;
        },
        onTrace: (tr) => {
          traceModel = tr.modelUsed;
        },
        onError: (err) => {
          throw new Error(`Unexpected stream error: ${err}`);
        },
      },
    });

    assert.equal(text, "Hello Rohan!");
    assert.equal(hadMutation, true);
    assert.equal(tools.length, 2);
    assert.ok(tools.every((t) => t.status === "completed"));
    assert.equal(handoffCount, 1);
    assert.equal(cardCount, 1);
    assert.equal(traceModel, "openai/gpt-4o-mini");
  } finally {
    globalThis.fetch = originalFetch;
  }
  console.log("[PASS] 6. Client SSE parser handled split chunks, malformed lines, tools, handoffs, cards, and trace");

  // 7. Chat history API route: GET, DELETE, validation, and persona isolation
  await clearChatHistory("rohan");
  await clearChatHistory("priya");
  await appendChatMessage("rohan", {
    id: "e2e-rohan-1",
    role: "user",
    content: "Rohan question",
  });
  await appendChatMessage("priya", {
    id: "e2e-priya-1",
    role: "user",
    content: "Priya question",
  });

  const missingParamRes = await chatHistoryGet(
    new Request("http://localhost:3000/api/bhai/chat-history")
  );
  assert.equal(missingParamRes.status, 400);

  const badHistStudentRes = await chatHistoryGet(
    new Request("http://localhost:3000/api/bhai/chat-history?studentId=nobody")
  );
  assert.equal(badHistStudentRes.status, 404);

  const rohanHistRes = await chatHistoryGet(
    new Request("http://localhost:3000/api/bhai/chat-history?studentId=rohan")
  );
  assert.equal(rohanHistRes.status, 200);
  const rohanHistJson = (await rohanHistRes.json()) as {
    messages: Array<{ id: string }>;
  };
  assert.deepEqual(
    rohanHistJson.messages.map((m) => m.id),
    ["e2e-rohan-1"]
  );

  const delRohanRes = await chatHistoryDelete(
    new Request("http://localhost:3000/api/bhai/chat-history?studentId=rohan", {
      method: "DELETE",
    })
  );
  assert.equal(delRohanRes.status, 200);

  const priyaAfterDelRes = await chatHistoryGet(
    new Request("http://localhost:3000/api/bhai/chat-history?studentId=priya")
  );
  const priyaAfterDelJson = (await priyaAfterDelRes.json()) as {
    messages: Array<{ id: string }>;
  };
  assert.deepEqual(
    priyaAfterDelJson.messages.map((m) => m.id),
    ["e2e-priya-1"]
  );
  await clearChatHistory("priya");
  console.log("[PASS] 7. GET & DELETE /api/bhai/chat-history validated & isolated");

  await resetState();
  console.log("\nAll 7 Phase 9 E2E integration & security tests passed!");
}

runE2eIntegrationTests().catch((err) => {
  console.error("Phase 8 E2E test failed:", err);
  process.exit(1);
});
