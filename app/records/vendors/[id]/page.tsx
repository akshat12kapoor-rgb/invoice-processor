import type { Metadata } from "next";
import { Vendor } from "./vendor";

/** The vendor's name follows once the page has loaded it. */
export async function generateMetadata({ params }: PageProps<"/records/vendors/[id]">): Promise<Metadata> {
  return { title: (await params).id === "new" ? "Add a vendor" : "Vendor" };
}

export default function VendorPage() {
  return <Vendor />;
}
