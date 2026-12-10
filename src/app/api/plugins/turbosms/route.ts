import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth-server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getTurboSmsBalance,
  notifyTicketStatus,
  refreshSmsStatuses,
  sendTemplateToTicket,
} from "@/lib/plugins/turbosms-service";

// TurboSMS plugin endpoint. All provider calls happen server-side so the API
// key never leaves the server; the service-role client reads the admin-only
// plugin config and writes the delivery log.
//
//   GET                          -> { enabled, showBalance, balance }
//   POST { action: "send",   ticketId, templateId }
//   POST { action: "notify", ticketId, status }   (after a status change)
//   POST { action: "status", ticketId } | { action: "status", messageIds }
//
// `send`, `status` and `balance` themselves live in lib/plugins/turbosms.ts.

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const admin = createAdminClient();
  const result = await getTurboSmsBalance(admin);
  return NextResponse.json(result, { headers: NO_STORE });
}

export async function POST(request: Request) {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  if (!body || typeof body.action !== "string") {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const admin = createAdminClient();

  try {
    switch (body.action) {
      case "send": {
        const ticketId = Number(body.ticketId);
        const templateId = Number(body.templateId);
        if (!Number.isFinite(ticketId) || !Number.isFinite(templateId)) {
          return NextResponse.json({ error: "invalid_request" }, { status: 400 });
        }
        const { data: template } = await admin
          .from("sms_templates")
          .select("id, name, message")
          .eq("id", templateId)
          .maybeSingle();
        if (!template) {
          return NextResponse.json({ error: "template_not_found" }, { status: 404 });
        }
        const result = await sendTemplateToTicket(admin, ticketId, template);
        return NextResponse.json(result, { headers: NO_STORE });
      }

      case "notify": {
        const ticketId = Number(body.ticketId);
        if (!Number.isFinite(ticketId) || typeof body.status !== "string") {
          return NextResponse.json({ error: "invalid_request" }, { status: 400 });
        }
        const result = await notifyTicketStatus(admin, ticketId, body.status);
        return NextResponse.json(result, { headers: NO_STORE });
      }

      case "status": {
        const ticketId = body.ticketId != null ? Number(body.ticketId) : undefined;
        const messageIds = Array.isArray(body.messageIds)
          ? body.messageIds.map(Number).filter(Number.isFinite)
          : undefined;
        if (ticketId == null && !messageIds?.length) {
          return NextResponse.json({ error: "invalid_request" }, { status: 400 });
        }
        const result = await refreshSmsStatuses(admin, { ticketId, messageIds });
        return NextResponse.json(result, { headers: NO_STORE });
      }

      default:
        return NextResponse.json({ error: "unknown_action" }, { status: 400 });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "TurboSMS request failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
