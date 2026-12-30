import type { Metadata } from "next";
import { Records } from "./records";
import { TABS } from "./tabs";

export async function generateMetadata({ params }: PageProps<"/records/[tab]">): Promise<Metadata> {
  const { tab } = await params;
  return { title: TABS.find((t) => t.id === tab)?.label ?? "Records" };
}

export default function RecordsPage() {
  return <Records />;
}
