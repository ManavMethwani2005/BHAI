import { resetState } from "@/lib/agent/db";
import { AppError, createErrorResponse } from "@/lib/utils/errors";
import { NextResponse } from "next/server";

export async function POST() {
  try {
    if (
      process.env.NODE_ENV === "production" &&
      process.env.ALLOW_DEMO_RESET !== "true"
    ) {
      throw new AppError(
        "Demo state reset is disabled in production.",
        {
          statusCode: 403,
          code: "DEMO_RESET_DISABLED",
        }
      );
    }

    const db = await resetState();
    return NextResponse.json({ ok: true, students: db.students });
  } catch (error) {
    return createErrorResponse(error);
  }
}
