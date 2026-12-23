// Full-access read of the Plugins page catalog. Read-only: listing never installs.

import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth-server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { hasFullAccess } from "@/lib/types";
import { applyMode, readCatalog } from "@/lib/plugins/catalog";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const supabase = await createClient();
  const { data: caller } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();
  if (!hasFullAccess(caller?.role)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const entries = await readCatalog(createAdminClient());
  return NextResponse.json({ entries, mode: applyMode() }, { headers: NO_STORE });
}
