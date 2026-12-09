import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth-server";
import { createClient } from "@/lib/supabase/server";
import {
  readUpdateState,
  requestUpdateAction,
  updaterDir,
} from "@/lib/updater";

// Update banner backend: GET polls the runner state, POST asks for an update
// or a rollback. Admins only. 404 where the updater is not configured.

const NO_STORE = { "Cache-Control": "no-store" };

async function requireAdmin() {
  const user = await getUser();
  if (!user) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();
  return data?.role === "admin" ? user : null;
}

export async function GET() {
  if (!updaterDir()) {
    return NextResponse.json({ error: "disabled" }, { status: 404 });
  }
  if (!(await requireAdmin())) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  return NextResponse.json(await readUpdateState(), { headers: NO_STORE });
}

export async function POST(request: Request) {
  if (!updaterDir()) {
    return NextResponse.json({ error: "disabled" }, { status: 404 });
  }
  const user = await requireAdmin();
  if (!user) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  let action: unknown;
  try {
    ({ action } = await request.json());
  } catch {
    /* handled below */
  }
  if (action !== "update" && action !== "rollback") {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }

  const result = await requestUpdateAction(action, user.email ?? user.id);
  if (!result.ok) {
    return NextResponse.json({ error: result.code }, { status: 409 });
  }
  return NextResponse.json(await readUpdateState(), {
    status: 202,
    headers: NO_STORE,
  });
}
