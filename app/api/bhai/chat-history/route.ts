import { clearChatHistory, getChatHistory } from "@/lib/agent/db";
import { AppError, createErrorResponse } from "@/lib/utils/errors";
import { NextResponse } from "next/server";

function getRequiredStudentId(request: Request): string {
  const { searchParams } = new URL(request.url);
  const studentId = searchParams.get("studentId")?.trim();
  if (!studentId) {
    throw new AppError("studentId query parameter is required.", {
      statusCode: 400,
      code: "MISSING_STUDENT_ID",
    });
  }
  return studentId;
}

export async function GET(request: Request) {
  try {
    const studentId = getRequiredStudentId(request);
    const messages = await getChatHistory(studentId);
    return NextResponse.json({ studentId, messages });
  } catch (error) {
    return createErrorResponse(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const studentId = getRequiredStudentId(request);
    await clearChatHistory(studentId);
    return NextResponse.json({ ok: true, studentId });
  } catch (error) {
    return createErrorResponse(error);
  }
}
