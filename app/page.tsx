"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import Link from "next/link";
import { api, Button, Card, linkLook, PageHeader, Problem, Spinner } from "@/components/ui";
import { STAGES } from "@/lib/types";

const SAMPLES = [
  { file: "1-happy-path", title: "Clean invoice", about: "Text PDF that quotes its PO, and the amounts match." },
  { file: "2-split-po-overrun", title: "Third bill on one PO", about: "Two earlier invoices already used most of the order." },
  { file: "3-duplicate-rescanned", title: "Same bill, sent again", about: "A scan of an approved invoice, with its number written differently." },
  { file: "4-no-po-two-matches", title: "No PO quoted", about: "Two open orders fit equally well." },
  { file: "5-scan-totals-wrong", title: "Totals do not add up", about: "A scan where the subtotal is higher than its line items." },
  { file: "6-short-delivery", title: "Billed more than arrived", about: "1,000 boxes billed. Two part deliveries add up to 800." },
];
const BY_EMAIL = [
  { file: "7-email-before-update", title: "Helmets, sent first" },
  { file: "8-email-after-update", title: "Gloves, sent second" },
];

export default function ProcessPage() {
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
    <div className="grid grid-cols-1 gap-8">
      <PageHeader
        title="Process an invoice"
        about="AI reads the invoice. Fixed rules then check it against your vendors, purchase orders and deliveries, and explain the decision."
      />
      {error && <Problem>{error}</Problem>}

      <div className="grid items-start gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="grid gap-6">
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
            className={`grid justify-items-center gap-3 rounded-xl border-2 border-dashed px-6 py-12 text-center ${over ? "border-info bg-info-soft" : "border-line bg-surface"}`}
          >
            <p className="font-semibold">Drop a PDF invoice here</p>
            <p className="text-sm text-muted">Text or scanned, up to 4 MB. This is a demo, so please use made-up invoices only.</p>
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
            <Button disabled={Boolean(busy)} onClick={() => input.current?.click()}>
              {busy === "upload" && <Spinner />} Choose a file
            </Button>
          </div>

          <Card>
            <h2 className="border-b border-line px-5 py-4 font-semibold">Or try a sample</h2>
            <ul className="divide-y divide-line">
              {SAMPLES.map((s) => (
                <li key={s.file} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                  <div className="min-w-0 flex-1 basis-60">
                    <p className="font-medium">{s.title}</p>
                    <p className="text-sm text-muted">{s.about}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <a href={`/samples/${s.file}.pdf`} target="_blank" className={`px-2 py-2 text-sm ${linkLook}`}>
                      View PDF
                    </a>
                    <Button tone="quiet" disabled={Boolean(busy)} onClick={() => startSample(s.file)} aria-label={`Process sample: ${s.title}`}>
                      {busy === s.file && <Spinner />} Process
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <h2 className="border-b border-line px-5 py-4 font-semibold">Send these by email</h2>
            <div className="grid gap-4 px-5 py-4 text-sm">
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

        <Card className="p-5">
          <h2 className="font-semibold">What happens next</h2>
          <ol className="mt-4 grid gap-4">
            {STAGES.map((s, i) => (
              <li key={s.id} className="flex gap-3 text-sm">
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
