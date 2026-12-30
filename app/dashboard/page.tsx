import type { Metadata } from "next";
import { Suspense } from "react";
import { Loading, PageHeader } from "@/components/ui";
import { Dashboard } from "./dashboard";

export const metadata: Metadata = { title: "Dashboard" };

/** The filters are in the address, which is only known in the browser, so the outline is all the server can send. */
export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="grid grid-cols-1 gap-4">
          <PageHeader title="Dashboard" />
          <Loading />
        </div>
      }
    >
      <Dashboard />
    </Suspense>
  );
}
