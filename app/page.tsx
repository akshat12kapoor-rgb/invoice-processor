import type { Metadata } from "next";
import { Process } from "./process";

export const metadata: Metadata = { title: "Process an invoice" };

export default function ProcessPage() {
  return <Process />;
}
