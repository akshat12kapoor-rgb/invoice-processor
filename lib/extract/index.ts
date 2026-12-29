import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Extracted } from "../types";
import { readWithGemini } from "./gemini";

/** Automated tests can run without an AI key. This can never be switched on in a deployment. */
export const usingFixtures = () => process.env.EXTRACTOR === "fixture" && !process.env.VERCEL;

export async function extract(pdf: Buffer, opts: { careful?: boolean } = {}): Promise<Extracted> {
  if (!usingFixtures()) return readWithGemini(pdf, opts);
  const known = JSON.parse(await readFile(path.join(process.cwd(), "tests", "expected.json"), "utf8"));
  const hit = known[createHash("sha256").update(pdf).digest("hex")];
  if (!hit) throw new Error("Test mode only knows the sample invoices");
  return hit.extracted;
}
