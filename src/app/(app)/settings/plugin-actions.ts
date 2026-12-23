"use server";

import { revalidatePath } from "next/cache";
import { getUser } from "@/lib/auth-server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { hasFullAccess } from "@/lib/types";
import { serverPlugins } from "@/lib/plugins/registry.server";

// Plugin config may hold a provider secret, so the write goes through the
// service-role client behind an explicit full-access check. Core only verifies the
// caller and revalidates; the plugin decides what the fields mean.

export type PluginSaveState = { error: string | null; ok: boolean };

export async function savePluginSettings(
  _prev: PluginSaveState,
  formData: FormData,
): Promise<PluginSaveState> {
  const user = await getUser();
  if (!user) return { ok: false, error: "forbidden" };

  const supabase = await createClient();
  const { data: caller } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();
  if (!hasFullAccess(caller?.role)) return { ok: false, error: "forbidden" };

  const pluginKey = String(formData.get("pluginKey") ?? "");
  const plugin = serverPlugins.find((p) => p.key === pluginKey);
  if (!plugin?.saveSettings) return { ok: false, error: "not_found" };

  const { error } = await plugin.saveSettings(createAdminClient(), formData);
  if (error) return { ok: false, error };

  revalidatePath("/settings");
  revalidatePath("/workflows");
  return { ok: true, error: null };
}
