"use client";

// The Plugins tab. Panels come from the installed plugins' settings loaders;
// the catalog owns the cards, so each panel renders inside its plugin's card
// (behind the gear) instead of stacked above the list.

import PluginCatalog from "@/components/settings/PluginCatalog";
import type { PluginPanelData } from "@/lib/plugins/hooks";

export default function PluginSettingsHost({
  panels,
}: {
  panels: PluginPanelData[];
}) {
  return <PluginCatalog panels={panels} />;
}
