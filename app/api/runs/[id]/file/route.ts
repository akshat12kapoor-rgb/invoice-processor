import { getRun } from "@/lib/db";
import { loadPdf } from "@/lib/storage";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const run = await getRun((await params).id);
  if (!run?.storage_key) return new Response("No PDF is stored for this invoice", { status: 404 });
  return new Response(new Uint8Array(await loadPdf(run.storage_key)), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=3600",
    },
  });
}
