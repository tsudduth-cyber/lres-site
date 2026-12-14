import { timingSafeEqual } from "crypto";
import { inboundToken, saveRentRoll } from "@/lib/data";
import { rentRoll } from "@/lib/appfolio";
import { isAdmin, deny } from "@/lib/auth";
import { origin } from "@/lib/http";

export const dynamic = "force-dynamic";

// Postmark inbound webhook. The AppFolio "Rent Roll" scheduled report is emailed to the
// Postmark inbound address; Postmark posts each email here as JSON and the CSV attachment
// becomes the rent roll the AppFolio Check runs against.

type Attachment = { Name?: string; Content?: string };
type Inbound = { Subject?: string; Attachments?: Attachment[] };

function okToken(got: string | null) {
  if (!got) return false;
  const a = Buffer.from(got),
    b = Buffer.from(inboundToken());
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  if (!okToken(new URL(req.url).searchParams.get("token"))) return new Response("Unauthorized", { status: 401 });
  const mail = (await req.json().catch(() => ({}))) as Inbound;
  const files = (mail.Attachments ?? []).filter((a) => /\.csv$/i.test(a.Name || "") && a.Content);
  let result = "No rent roll CSV attached.";
  for (const f of files) {
    try {
      const rows = rentRoll(Buffer.from(f.Content!, "base64").toString("utf8").replace(/^﻿/, ""));
      if (!rows.length) continue;
      await saveRentRoll(rows);
      result = `Loaded ${rows.length} units from ${f.Name}.`;
      break;
    } catch (e) {
      result = (e as Error).message;
    }
  }
  // Always 200 so Postmark doesn't keep retrying an email this can't read.
  return Response.json({ subject: mail.Subject, result });
}

// Signed-in admins open this address once to get the webhook link to paste into Postmark.
export async function GET(req: Request) {
  if (!isAdmin(req)) return deny();
  return new Response(`${origin(req)}/api/inbound?token=${inboundToken()}`, {
    headers: { "content-type": "text/plain", "cache-control": "no-store" },
  });
}
