import { getAllStudents, getStudentById } from "@/lib/agent/db";
import { createErrorResponse } from "@/lib/utils/errors";
import { NextResponse } from "next/server";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const studentId = searchParams.get("studentId")?.trim();

    if (studentId) {
      const student = await getStudentById(studentId);
      return NextResponse.json({ student });
    }

    const students = await getAllStudents();
    return NextResponse.json({ students });
  } catch (error) {
    return createErrorResponse(error);
  }
}
