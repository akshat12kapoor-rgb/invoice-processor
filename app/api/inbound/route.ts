import { after } from "next/server";
import { Resend } from "resend";
import { getVendors, pool } from "@/lib/db";
import { BadFile, createRun, MAX_BYTES, processRun } from "@/lib/pipeline/run";
import { bareEmail } from "@/lib/rules";

export const maxDuration = 300;

const MAX_PDFS = 5;

/** Resend calls this when an email arrives. Only invoices from known vendors reach the AI. */
export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret || !process.env.RESEND_API_KEY) return Response.json({ error: "Email intake is not set up" }, { status: 503 });
  const resend = new Resend(process.env.RESEND_API_KEY);

  let event;
  try {
    event = resend.webhooks.verify({
      payload: await request.text(), // the signature covers the exact bytes sent
      headers: {
        id: request.headers.get("svix-id") ?? "",
        timestamp: request.headers.get("svix-timestamp") ?? "",
        signature: request.headers.get("svix-signature") ?? "",
      },
      webhookSecret: secret,
    });
  } catch {
    return Response.json({ error: "Invalid signature" }, { status: 401 });
  }
  if (event.type !== "email.received") return Response.json({ ignored: event.type });

  const { email_id: emailId, subject } = event.data;
  const sender = bareEmail(event.data.from);
  const log = (note: string) =>
    pool().query("insert into inbound_log (email_id, sender, subject, note) values ($1,$2,$3,$4) on conflict (email_id) do nothing", [
      emailId,
      sender,
      subject?.slice(0, 200) ?? null,
      note,
    ]);
  const skip = async (note: string) => {
    await log(note);
    return Response.json({ skipped: note });
  };

  if (!(await getVendors()).some((v) => v.email.toLowerCase() === sender)) return skip("Unknown sender, so it was not opened");

  const { data: list, error } = await resend.emails.receiving.attachments.list({ emailId });
  if (error) throw new Error(`Could not list attachments: ${error.message}`); // a 500 tells Resend it was not handled
  const pdfs = list.data.filter((a) => a.content_type === "application/pdf" || a.filename?.toLowerCase().endsWith(".pdf"));
  if (!pdfs.length) return skip("No PDF attached");

  const ids: string[] = [];
  const problems: string[] = [];
  if (pdfs.length > MAX_PDFS) problems.push(`Only the first ${MAX_PDFS} of ${pdfs.length} PDFs were taken in`);
  // Whatever happens to a later attachment, the ones already taken in still get processed, one
  // at a time to stay inside the AI's rate limit.
  after(async () => {
    for (const id of ids) await processRun(id);
  });
  for (const a of pdfs.slice(0, MAX_PDFS)) {
    const name = a.filename ?? "invoice.pdf";
    try {
      if (a.size > MAX_BYTES) throw new BadFile("The file is larger than 4 MB");
      const res = await fetch(a.download_url);
      if (!res.ok) throw new Error(`Could not download ${name}: ${res.status}`);
      const id = await createRun({
        bytes: Buffer.from(await res.arrayBuffer()),
        filename: name,
        source: "email",
        sender,
        emailId,
        attachmentId: a.id,
      });
      if (id) ids.push(id);
    } catch (err) {
      if (!(err instanceof BadFile)) throw err;
      problems.push(`${name}: ${err.message}`);
    }
  }
  if (problems.length) await log(problems.join(". "));
  return Response.json({ received: ids.length });
}
