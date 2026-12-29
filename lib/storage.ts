import { del, get, put } from "@vercel/blob";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

// Private Vercel Blob when deployed; a git-ignored folder when running locally.
const onVercelBlob = () => Boolean(process.env.VERCEL || process.env.BLOB_READ_WRITE_TOKEN);
const local = (key: string) => path.join(process.cwd(), ".data", path.basename(key));

export async function savePdf(id: string, bytes: Buffer): Promise<string> {
  const key = `invoices/${id}.pdf`;
  if (onVercelBlob()) {
    await put(key, bytes, { access: "private", contentType: "application/pdf", allowOverwrite: true });
  } else {
    await mkdir(path.dirname(local(key)), { recursive: true });
    await writeFile(local(key), bytes);
  }
  return key;
}

export async function loadPdf(key: string): Promise<Buffer> {
  if (!onVercelBlob()) return readFile(local(key));
  const blob = await get(key, { access: "private" });
  if (!blob || blob.statusCode !== 200) throw new Error("The stored PDF could not be found");
  return Buffer.from(await new Response(blob.stream).arrayBuffer());
}

export async function removePdf(key: string) {
  if (onVercelBlob()) await del(key);
  else await rm(local(key), { force: true });
}
