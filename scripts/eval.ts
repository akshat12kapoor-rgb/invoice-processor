/**
 * Compares what the real AI reads with what is printed on each sample invoice.
 *   npm run eval         one round
 *   npm run eval -- 3    three rounds, to catch answers that change between runs
 */
import { readFileSync } from "node:fs";
import { readWithGemini } from "../lib/extract/gemini";
import type { Extracted } from "../lib/types";

type Expected = { file: string; extracted: Extracted };
const samples = Object.values(JSON.parse(readFileSync("tests/expected.json", "utf8"))) as Expected[];
const rounds = Math.min(5, Math.max(1, Number(process.argv[2]) || 1));

/** Every field on its own row. "Prices include tax: no" and "not stated" lead to the same decision. */
function flatten(e: Extracted): Record<string, unknown> {
  const { lines, ...fields } = e;
  const out: Record<string, unknown> = { ...fields, taxIncludedInPrices: Boolean(e.taxIncludedInPrices), lineCount: lines.length };
  lines.forEach((l, i) => Object.entries(l).forEach(([k, v]) => (out[`line ${i + 1} ${k}`] = v)));
  return out;
}
const tidy = (v: unknown) => (typeof v === "string" ? v.toLowerCase().replace(/\s+/g, " ").trim() : v);

async function main() {
  let right = 0;
  let total = 0;
  for (let round = 1; round <= rounds; round++) {
    await Promise.all(samples.map(async (s) => {
      const started = Date.now();
      try {
        const got = flatten(await readWithGemini(readFileSync(`public/samples/${s.file}.pdf`)));
        const want = flatten(s.extracted);
        const wrong = Object.keys(want).filter((k) => tidy(got[k]) !== tidy(want[k]));
        total += Object.keys(want).length;
        right += Object.keys(want).length - wrong.length;
        const mistakes = wrong.map((k) => `\n    ${k}: printed ${JSON.stringify(want[k])}, read ${JSON.stringify(got[k])}`);
        console.log(`${wrong.length ? "✗" : "✓"} round ${round}  ${s.file}  ${((Date.now() - started) / 1000).toFixed(1)}s${mistakes.join("")}`);
      } catch (err) {
        total += Object.keys(flatten(s.extracted)).length;
        console.log(`✗ round ${round}  ${s.file}  ${err instanceof Error ? err.message : err}`);
      }
    }));
  }
  console.log(`\n${right} of ${total} fields correct`);
  process.exit(right === total ? 0 : 1);
}

void main();
