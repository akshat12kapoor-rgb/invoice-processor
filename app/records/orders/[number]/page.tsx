import type { Metadata } from "next";
import { Order } from "./order";

export async function generateMetadata({ params }: PageProps<"/records/orders/[number]">): Promise<Metadata> {
  const number = decodeURIComponent((await params).number);
  return { title: number === "new" ? "Add a purchase order" : number };
}

export default function OrderPage() {
  return <Order />;
}
