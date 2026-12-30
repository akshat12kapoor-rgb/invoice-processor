"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import Link from "next/link";
import { api, Button, Card, CardTitle, linkLook, PageHeader, Problem } from "@/components/ui";
import { STAGES } from "@/lib/types";

const SAMPLES = [
  { file: "1-happy-path", title: "Clean invoice", about: "Text PDF that quotes its order, and the amounts match." },
  { file: "2-split-po-overrun", title: "Third bill on one order", about: "Two earlier invoices already used most of the order." },
  { file: "3-duplicate-rescanned", title: "Same bill, sent again", about: "A scan of an approved invoice, with its number written differently." },
  { file: "4-no-po-two-matches", title: "No order quoted", about: "Two open orders fit equally well." },
  { file: "5-scan-totals-wrong", title: "Totals do not add up", about: "A scan where the subtotal is higher than its line items." },
  { file: "6-short-delivery", title: "Billed more than arrived", about: "1,000 boxes billed. Two part deliveries add up to 800." },
];
const BY_EMAIL = [
  { file: "7-email-before-update", title: "Helmets, sent first" },
  { file: "8-email-after-update", title: "Gloves, sent second" },
];

export function Process() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [over, setOver] = useState(false);

  async function start(label: string, getFile: () => Promise<File> | File) {
    setBusy(label);
    setError("");
    try {
      const file = await getFile();
      if (file.size > 4 * 1024 * 1024) throw new Error("The file is larger than 4 MB");
      const form = new FormData();
      form.set("file", file);
      const { id } = await api<{ id: string }>("/api/runs", { method: "POST", body: form });
      router.push(`/runs/${id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The upload did not work");
      setBusy("");
    }
  }

  const startSample = (name: string) =>
    start(name, async () => {
      const res = await fetch(`/samples/${name}.pdf`);
      if (!res.ok) throw new Error("The sample could not be loaded");
      return new File([await res.blob()], `${name}.pdf`, { type: "application/pdf" });
    });

  return (
    <div className="grid grid-cols-1 gap-4">
      <PageHeader
        title="Process an invoice"
        name="Process"
        about="AI reads the invoice. Fixed rules then check it against your vendors, purchase orders and deliveries, and explain the decision."
      />
      {error && <Problem>{error}</Problem>}

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid grid-cols-1 gap-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              const file = e.dataTransfer.files[0];
              if (file && !busy) void start("upload", () => file);
            }}
            className={`grid justify-items-center gap-2 rounded-md border-2 border-dashed px-6 py-8 text-center transition-colors ${over ? "border-info bg-info-soft" : "border-line-strong bg-surface"}`}
          >
            <p className="text-base font-semibold">Drop a PDF invoice here</p>
            <p className="mb-1 text-muted">Text or scanned, up to 4 MB. This is a demo, so please use made-up invoices only.</p>
            <input
              ref={input}
              type="file"
              accept="application/pdf"
              aria-label="Invoice PDF"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void start("upload", () => file);
                e.target.value = "";
              }}
            />
            <Button busy={busy === "upload"} disabled={Boolean(busy)} onClick={() => input.current?.click()}>
              Choose a file
            </Button>
          </div>

          <Card>
            <CardTitle>Or try a sample</CardTitle>
            <ul className="divide-y divide-line">
              {SAMPLES.map((s) => (
                <li key={s.file} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5">
                  <div className="min-w-0 flex-1 basis-60">
                    <p className="font-medium">{s.title}</p>
                    <p className="text-muted">{s.about}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <a href={`/samples/${s.file}.pdf`} target="_blank" className={`px-2 py-2 ${linkLook}`}>
                      View PDF
                    </a>
                    <Button tone="quiet" busy={busy === s.file} disabled={Boolean(busy)} onClick={() => startSample(s.file)} aria-label={`Process sample: ${s.title}`}>
                      Process
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <CardTitle>Send these by email</CardTitle>
            <div className="grid gap-3 px-4 py-3">
              <p className="max-w-prose">
                Both are correct bills from Vindhya Safety Supplies, with an order and a delivery on record. They show what the sender check does, so they have to
                arrive by email.
              </p>
              <ol className="grid max-w-prose list-decimal gap-2 pl-5">
                <li>Email the first one to the demo inbox from another vendor&apos;s address, Sahyadri&apos;s in this demo. It is held, only because of the sender.</li>
                <li>
                  Open the{" "}
                  <Link href="/records/vendors/vindhya" className={linkLook}>
                    vendor&apos;s record
                  </Link>{" "}
                  and change the email on file to a second mailbox you can send from.
                </li>
                <li>Email the second one from that mailbox. It is approved.</li>
              </ol>
              <p className="max-w-prose text-muted">Email from an address that no vendor has on file is not opened at all. The dashboard lists it.</p>
              <ul className="grid gap-2">
                {BY_EMAIL.map((s) => (
                  <li key={s.file}>
                    <a href={`/samples/${s.file}.pdf`} download className={linkLook}>
                      Download: {s.title}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </Card>
        </div>

        <Card>
          <CardTitle>What happens next</CardTitle>
          <ol className="grid gap-x-6 gap-y-3 px-4 py-3 md:max-xl:grid-cols-2">
            {STAGES.map((s, i) => (
              <li key={s.id} className="flex gap-3">
                <span className="w-4 shrink-0 text-right tabular-nums text-muted">{i + 1}</span>
                <span>
                  <span className="font-medium">{s.label}</span>
                  <span className="block text-muted">{s.about}</span>
                </span>
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </div>
  );
}
