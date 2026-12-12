// Core lifecycle events dispatched to every installed plugin.
//
// Status changes are reported here instead of calling a plugin endpoint
// directly, so any plugin can subscribe without core naming it.

import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { dispatchTicketStatusChanged } from "@/lib/plugins/hooks";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  if (!body || typeof body.type !== "string") {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  if (body.type === "ticket.statusChanged") {
    const ticketId = Number(body.ticketId);
    const status = String(body.status ?? "");
    if (!Number.isFinite(ticketId) || !status) {
      return NextResponse.json({ error: "invalid_request" }, { status: 400 });
    }
    await dispatchTicketStatusChanged(createAdminClient(), { ticketId, status });
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  }

  return NextResponse.json({ error: "unknown_event" }, { status: 400 });
}
