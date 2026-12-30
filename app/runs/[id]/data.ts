import { useState } from "react";
import { post } from "@/components/ui";
import type { EventRow, RunRow } from "@/lib/db";
import type { PurchaseOrder } from "@/lib/types";

/** What `/api/runs/[id]` returns. */
export type Data = {
  run: RunRow;
  events: EventRow[];
  /** This vendor's orders as they are now, for the person deciding. */
  pos: PurchaseOrder[];
  versions: Record<string, number>;
  original: { id: string; invoiceNumber: string | null } | null;
};
export type Reload = () => Promise<void>;

/** Runs an action, showing progress and any error next to its buttons. */
export function useAction(id: string, reload: Reload, onDone?: () => void) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const run = async (body: object) => {
    setWorking(true);
    setError("");
    try {
      await post(`/api/runs/${id}`, body);
      onDone?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work");
    }
    await reload();
    setWorking(false);
  };
  return { run, working, error };
}
