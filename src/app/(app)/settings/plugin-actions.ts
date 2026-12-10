"use server";

import { revalidatePath } from "next/cache";
import { getUser } from "@/lib/auth-server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { TURBOSMS_PLUGIN_KEY } from "@/lib/plugins/turbosms-service";

// Plugin config is admin-only and contains the provider API key, so writes go
// through the service-role client behind an explicit admin check (the same
// pattern as users-actions.ts). Message templates and status mappings contain
// no secrets and are written directly from the client under normal RLS.

export type SaveTurboSmsState = { error: string | null; ok: boolean };

export async function saveTurboSmsConfig(
  _prev: SaveTurboSmsState,
  formData: FormData,
): Promise<SaveTurboSmsState> {
  const user = await getUser();
  if (!user) return { ok: false, error: "forbidden" };

  const supabase = await createClient();
  const { data: caller } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();
  if (caller?.role !== "admin") return { ok: false, error: "forbidden" };

  const sender = String(formData.get("sender") ?? "").trim();
  const apiKey = String(formData.get("apiKey") ?? "").trim();
  const enabled = String(formData.get("enabled") ?? "") === "on";
  const showBalance = String(formData.get("showBalance") ?? "") === "on";

  if (!sender || !apiKey) return { ok: false, error: "required" };

  const admin = createAdminClient();
  const { error } = await admin.from("plugins").upsert(
    {
      key: TURBOSMS_PLUGIN_KEY,
      enabled,
      config: { sender, api_key: apiKey, show_balance: showBalance },
    },
    { onConflict: "key" },
  );
  if (error) return { ok: false, error: error.message };

  revalidatePath("/settings");
  revalidatePath("/workflows");
  return { ok: true, error: null };
}
