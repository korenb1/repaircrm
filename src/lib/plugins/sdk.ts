// Plugin extension points.
//
// Core knows no plugin by name. It renders whatever the two registries
// contain, so a build with no plugins has empty slots (no settings panel, no
// timeline renderers, no workflow cards) and still compiles.

import type { ComponentType } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

export type PluginSettingsData = Record<string, unknown>;

export interface PluginSettingsProps {
  pluginKey: string;
  data: PluginSettingsData;
  /** This plugin's translations for the active locale. */
  messages: Record<string, unknown>;
}

export interface WorkflowCard {
  key: string;
  label: string;
  value: number;
  /** Icon hint; core falls back to a money icon for unknown values. */
  icon?: "sms" | "money" | "count";
}

export interface TimelineRenderContext {
  meta: Record<string, unknown>;
  summary: string;
  /** This plugin's translations for the active locale. */
  messages: Record<string, unknown>;
}

export interface TimelineRenderer {
  // MUI icon component (or any component taking sx).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  icon: ComponentType<any>;
  color: string;
  text: (ctx: TimelineRenderContext) => string;
  /** Action under /api/plugins/<key>/<action> for the refresh button. */
  refreshAction?: string;
}

export interface TicketStatusEvent {
  ticketId: number;
  status: string;
}

export interface PluginApiContext {
  admin: SupabaseClient;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  searchParams: URLSearchParams;
}

/** Server half of a plugin: loaded only from server components and routes. */
export interface PluginServer {
  key: string;
  name: string;
  version: string;
  /** Admin-only payload for this plugin's settings panel. */
  loadSettings?: (admin: SupabaseClient) => Promise<PluginSettingsData>;
  /** Persist panel fields. Authorization is checked by the caller. */
  saveSettings?: (
    admin: SupabaseClient,
    formData: FormData,
  ) => Promise<{ error: string | null }>;
  /** Cards rendered next to My tickets / Overdue / Receivable. */
  workflowCards?: (admin: SupabaseClient) => Promise<WorkflowCard[]>;
  onTicketStatusChanged?: (
    admin: SupabaseClient,
    event: TicketStatusEvent,
  ) => Promise<void>;
  /** Handlers for /api/plugins/<key>/<action>. */
  api?: Record<string, (ctx: PluginApiContext) => Promise<unknown>>;
}

/** Version and source of a plugin compiled into this build (generated). */
export interface InstalledPlugin {
  version: string;
  ref: string | null;
  commit: string | null;
}

/** One entry of the plugins repo's index.json. */
export interface CatalogEntry {
  key: string;
  name: string;
  version: string;
  description?: string;
}

/**
 * How plugin changes reach this environment:
 *   updater     prod -- applied by the updater job (snapshot + auto-restore)
 *   autodeploy  staging -- picked up by the autodeploy timer within a minute
 *   manual      local -- run `npm run plugins:sync` and restart
 */
export type PluginApplyMode = "updater" | "autodeploy" | "manual";

/** Catalog entry merged with build and desired state. */
export interface CatalogRow extends CatalogEntry {
  installed: boolean;
  installedVersion: string | null;
  desired: boolean;
  /** `plugins.enabled`: the plugin's own on/off switch on its card. */
  enabled: boolean;
  /** Requested on the Plugins page, waiting for the next deploy. */
  pending: "install" | "remove" | null;
  /** Newest release (prod) or branch version (staging). */
  latestVersion: string | null;
  latestTag: string | null;
  /** Changelog of the newest release, from its annotated tag. */
  notes: string | null;
  updateAvailable: boolean;
}

/** Client half of a plugin: imported only from client components. */
export interface PluginClient {
  key: string;
  settings?: ComponentType<PluginSettingsProps>;
  /** Timeline renderers keyed by ticket_events.kind. */
  timeline?: Record<string, TimelineRenderer>;
  messages?: Record<string, Record<string, unknown>>;
}
