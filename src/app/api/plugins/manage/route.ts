// Install / remove plugins from the Plugins page. Needs full access.
//
//   POST { action: "install" | "remove" | "cancel", key }
//
// Records the desired state, then hands it to whatever deploys this
// environment (see PluginApplyMode). Nothing is downloaded or built in this
// request -- Next.js cannot load new code at runtime.
//   install  prod: pinned to the plugin's newest release tag
//            staging: follows PLUGINS_TRACK, no pin
//   remove   code leaves the next build; tables and settings are kept
//   cancel   drop a pending install/removal

import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth-server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { hasFullAccess } from "@/lib/types";
import { applyMode, readIndex } from "@/lib/plugins/catalog";
import { installedPlugins } from "@/lib/plugins/registry.server";
import { KEY_RE, listRemoteReleases, pluginsRepo, trackedBranch } from "@/lib/plugins/source";
import { requestUpdateAction } from "@/lib/updater";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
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

  const body = await request.json().catch(() => null);
  const key = String(body?.key ?? "");
  const action = String(body?.action ?? "");
  if (
    !KEY_RE.test(key) ||
    !["install", "remove", "cancel", "enable", "disable"].includes(action)
  ) {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  // Only plugins the catalog publishes (or already built in) can be managed.
  const listed = (await readIndex()).some((e) => e.key === key);
  if (!listed && !installedPlugins[key]) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const admin = createAdminClient();

  // Enable/disable only flips plugins.enabled: the code stays in the build and
  // nothing is deployed, so this never queues an update.
  if (action === "enable" || action === "disable") {
    const enabled = action === "enable";
    const { data: updated, error: updateError } = await admin
      .from("plugins")
      .update({ enabled })
      .eq("key", key)
      .select("key");
    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 });
    }
    if (!updated?.length) {
      const { error: insertError } = await admin.from("plugins").insert({
        key,
        enabled,
        // A plugin that is already in the build must not read as pending removal.
        desired: Boolean(installedPlugins[key]),
      });
      if (insertError) {
        return NextResponse.json({ error: insertError.message }, { status: 500 });
      }
    }
    return NextResponse.json(
      { ok: true, mode: applyMode(), queued: false },
      { headers: NO_STORE },
    );
  }

  const by = user.email ?? user.id;
  let desired: boolean;
  let pinnedRef: string | null = null;
  if (action === "install") {
    desired = true;
    if (!trackedBranch()) {
      const [newest] = await listRemoteReleases(pluginsRepo(), key).catch(() => []);
      if (!newest) {
        return NextResponse.json({ error: "no_release" }, { status: 409 });
      }
      pinnedRef = newest.tag;
    }
  } else if (action === "remove") {
    desired = false;
  } else {
    desired = Boolean(installedPlugins[key]);
    pinnedRef = installedPlugins[key]?.ref ?? null;
  }

  const { error } = await admin.from("plugins").upsert(
    {
      key,
      desired,
      pinned_ref: pinnedRef,
      // Resolved to commit + integrity by `plugins:pin` during the deploy.
      pinned_commit: null,
      pinned_integrity: null,
      requested_by: by,
      requested_at: new Date().toISOString(),
    },
    { onConflict: "key" },
  );
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const mode = applyMode();
  let queued = false;
  if (mode === "updater" && action !== "cancel") {
    const result = await requestUpdateAction("plugins", by);
    // "busy": another job runs now; the change is recorded and the next
    // plugins job (or update) applies it.
    queued = result.ok;
  }
  return NextResponse.json({ ok: true, mode, queued }, { headers: NO_STORE });
}
