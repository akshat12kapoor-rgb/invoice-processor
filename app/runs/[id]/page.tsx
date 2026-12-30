import type { Metadata } from "next";
import { Invoice } from "./invoice";

export const metadata: Metadata = { title: "Invoice" };

export default function InvoicePage() {
  return <Invoice />;
}
