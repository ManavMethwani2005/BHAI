import { Suspense } from "react";
import { connection } from "next/server";
import { getAllStudents } from "@/lib/agent/db";
import { WorkspaceLayout } from "@/components/layout/WorkspaceLayout";

async function WorkspaceLoader() {
  await connection();
  const students = await getAllStudents();
  return <WorkspaceLayout initialStudents={students} />;
}

export default function Home() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
          Loading Bhai workspace...
        </div>
      }
    >
      <WorkspaceLoader />
    </Suspense>
  );
}
