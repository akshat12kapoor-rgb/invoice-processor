import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

const COOKIE = "ap_session";
const token = (passcode: string) => createHmac("sha256", passcode).update("invoice-processor-session").digest("hex");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Viewing is open; anything that spends AI quota or changes data needs the passcode. */
export async function isAllowed(): Promise<boolean> {
  const passcode = process.env.APP_PASSCODE;
  if (!passcode) return !process.env.VERCEL; // open on your own machine, closed if a deployment forgets to set it
  return same((await cookies()).get(COOKIE)?.value ?? "", token(passcode));
}

export async function signIn(attempt: string): Promise<boolean> {
  const passcode = process.env.APP_PASSCODE;
  if (!passcode || !same(token(attempt), token(passcode))) return false;
  (await cookies()).set(COOKIE, token(passcode), {
    httpOnly: true,
    sameSite: "lax",
    secure: Boolean(process.env.VERCEL),
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return true;
}

export const denied = () => Response.json({ error: "Enter the passcode to continue", needsPasscode: true }, { status: 401 });

/** The dashboard is public but senders are real people, so visitors see n•••@example.com. */
export async function viewerJson(data: unknown): Promise<Response> {
  const json = JSON.stringify(data);
  const body = (await isAllowed()) ? json : json.replace(/([A-Za-z0-9])[A-Za-z0-9._%+-]*@(?=[A-Za-z0-9])/g, "$1•••@");
  return new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
