import { runBhaiOrchestrator } from "@/lib/agent/orchestrator";
import { AppError, createErrorResponse } from "@/lib/utils/errors";

export async function POST(request: Request): Promise<Response> {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new AppError("Invalid JSON request body.", {
        statusCode: 400,
        code: "INVALID_JSON",
      });
    }

    // Only allow per-request simulateFailure outside production.
    if (
      process.env.NODE_ENV === "production" &&
      body &&
      typeof body === "object" &&
      "simulateFailure" in body
    ) {
      delete (body as Record<string, unknown>).simulateFailure;
    }

    const { response } = await runBhaiOrchestrator(body, {
      abortSignal: request.signal,
    });

    return response;
  } catch (error) {
    return createErrorResponse(error);
  }
}
