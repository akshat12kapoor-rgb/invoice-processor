import { isAllowed, signIn } from "@/lib/auth";

export async function GET() {
  return Response.json({ allowed: await isAllowed() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const { passcode } = await request.json().catch(() => ({}));
  if (typeof passcode === "string" && (await signIn(passcode))) return Response.json({ ok: true });
  await new Promise((r) => setTimeout(r, 800)); // slows down guessing
  return Response.json({ error: "That passcode is not right" }, { status: 403 });
}
