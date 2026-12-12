// Core-side helpers that walk the server registry. Plugins that fail are
// skipped: a broken plugin must hide its slot, not break the page.

import type { SupabaseClient } from "@supabase/supabase-js";
import { serverPlugins } from "@/lib/plugins/registry.server";
import type { TicketStatusEvent, WorkflowCard } from "@/lib/plugins/sdk";

export interface PluginPanelData {
  key: string;
  name: string;
  version: string;
  data: Record<string, unknown>;
}

export async function loadPluginPanels(
  admin: SupabaseClient,
): Promise<PluginPanelData[]> {
  const panels: PluginPanelData[] = [];
  for (const plugin of serverPlugins) {
    if (!plugin.loadSettings) continue;
    let data: Record<string, unknown> = {};
    try {
      data = await plugin.loadSettings(admin);
    } catch {
      /* plugin unavailable -- render its panel empty */
    }
    panels.push({
      key: plugin.key,
      name: plugin.name,
      version: plugin.version,
      data,
    });
  }
  return panels;
}

export async function getPluginWorkflowCards(
  admin: SupabaseClient,
): Promise<WorkflowCard[]> {
  const cards: WorkflowCard[] = [];
  for (const plugin of serverPlugins) {
    if (!plugin.workflowCards) continue;
    try {
      cards.push(...(await plugin.workflowCards(admin)));
    } catch {
      /* hide the card, never fail the page */
    }
  }
  return cards;
}

export async function dispatchTicketStatusChanged(
  admin: SupabaseClient,
  event: TicketStatusEvent,
): Promise<void> {
  await Promise.all(
    serverPlugins.map(async (plugin) => {
      if (!plugin.onTicketStatusChanged) return;
      try {
        await plugin.onTicketStatusChanged(admin, event);
      } catch {
        /* the plugin records its own failure in the timeline */
      }
    }),
  );
}
