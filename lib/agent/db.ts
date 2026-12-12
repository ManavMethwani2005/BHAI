import { promises as fs } from "node:fs";
import path from "node:path";
import { StudentDatabaseSchema } from "./schemas";
import type { Student, StudentDatabase } from "./types";
import { AppError } from "@/lib/utils/errors";

const DATA_DIR = path.join(process.cwd(), "data");
const SEED_PATH = path.join(DATA_DIR, "seed.json");
const STATE_PATH = path.join(DATA_DIR, "state.json");

async function readAndValidateJsonFile(
  filePath: string,
  label: string
): Promise<StudentDatabase> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf-8");
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err?.code === "ENOENT") {
      throw new AppError(`${label} file not found at ${filePath}.`, {
        statusCode: 500,
        code: "DATA_FILE_MISSING",
        cause: error,
      });
    }
    throw new AppError(`Failed to read ${label} file.`, {
      statusCode: 500,
      code: "DATA_READ_ERROR",
      cause: error,
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new AppError(`${label} contains invalid JSON.`, {
      statusCode: 500,
      code: "DATA_INVALID_JSON",
      cause: error,
    });
  }

  const result = StudentDatabaseSchema.safeParse(parsed);
  if (!result.success) {
    throw new AppError(`${label} failed schema validation.`, {
      statusCode: 500,
      code: "DATA_VALIDATION_ERROR",
      details: result.error.flatten(),
    });
  }

  return result.data;
}

async function writeStateFileAtomically(data: StudentDatabase): Promise<void> {
  const validatedBefore = StudentDatabaseSchema.safeParse(data);
  if (!validatedBefore.success) {
    throw new AppError("Cannot persist invalid database state.", {
      statusCode: 400,
      code: "DATA_VALIDATION_ERROR",
      details: validatedBefore.error.flatten(),
    });
  }

  await fs.mkdir(DATA_DIR, { recursive: true });
  const tempPath = `${STATE_PATH}.${process.pid}.${Date.now()}.tmp`;
  const serialized = `${JSON.stringify(validatedBefore.data, null, 2)}\n`;

  try {
    await fs.writeFile(tempPath, serialized, "utf-8");
    await fs.rename(tempPath, STATE_PATH);
  } catch (error) {
    await fs.unlink(tempPath).catch(() => undefined);
    throw new AppError("Failed to write state.json safely.", {
      statusCode: 500,
      code: "DATA_WRITE_ERROR",
      cause: error,
    });
  }

  // Re-read and validate after write to guarantee persisted integrity.
  await readAndValidateJsonFile(STATE_PATH, "state.json");
}

async function ensureStateInitialized(): Promise<void> {
  try {
    await fs.access(STATE_PATH);
  } catch {
    const seedData = await readAndValidateJsonFile(SEED_PATH, "seed.json");
    await writeStateFileAtomically(seedData);
  }
}

export async function getDatabase(): Promise<StudentDatabase> {
  await ensureStateInitialized();
  return readAndValidateJsonFile(STATE_PATH, "state.json");
}

export async function getAllStudents(): Promise<Student[]> {
  const db = await getDatabase();
  return db.students;
}

export async function getStudentById(studentId: string): Promise<Student> {
  const normalizedId = studentId.trim().toLowerCase();
  if (!normalizedId) {
    throw new AppError("Student ID must not be empty.", {
      statusCode: 400,
      code: "INVALID_STUDENT_ID",
    });
  }

  const db = await getDatabase();
  const student = db.students.find(
    (item) => item.studentId.toLowerCase() === normalizedId
  );

  if (!student) {
    const available = db.students.map((s) => s.studentId).join(", ");
    throw new AppError(
      `Unknown student ID "${studentId}". Available students: ${available}.`,
      {
        statusCode: 404,
        code: "STUDENT_NOT_FOUND",
      }
    );
  }

  return student;
}

export async function updateDatabase(
  updatedData: StudentDatabase
): Promise<StudentDatabase> {
  await ensureStateInitialized();
  await writeStateFileAtomically(updatedData);
  return readAndValidateJsonFile(STATE_PATH, "state.json");
}

export async function resetState(): Promise<StudentDatabase> {
  const seedData = await readAndValidateJsonFile(SEED_PATH, "seed.json");
  await writeStateFileAtomically(seedData);
  return readAndValidateJsonFile(STATE_PATH, "state.json");
}
