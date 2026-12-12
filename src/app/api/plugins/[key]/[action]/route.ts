// Generic plugin endpoint: /api/plugins/<key>/<action>.
//
// Plugins register handlers by name in their server definition; core only
// authenticates, finds the handler and serializes the result. Provider keys
// stay server-side because every handler receives the admin client.

import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { serverPlugins } from "@/lib/plugins/registry.server";

const NO_STORE = { "Cache-Control": "no-store" };

async function handle(
  request: Request,
  params: Promise<{ key: string; action: string }>,
  body: unknown,
) {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { key, action } = await params;
  const plugin = serverPlugins.find((p) => p.key === key);
  const handler = plugin?.api?.[action];
  if (!handler) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  try {
    const result = await handler({
      admin: createAdminClient(),
      body,
      searchParams: new URL(request.url).searchParams,
    });
    return NextResponse.json(result ?? {}, { headers: NO_STORE });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Plugin request failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

export async function GET(
  request: Request,
  ctx: { params: Promise<{ key: string; action: string }> },
) {
  return handle(request, ctx.params, null);
}

export async function POST(
  request: Request,
  ctx: { params: Promise<{ key: string; action: string }> },
) {
  const body = await request.json().catch(() => null);
  return handle(request, ctx.params, body);
}
