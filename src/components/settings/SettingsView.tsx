"use client";
import { useState } from "react";
import { Box, Paper, Tab, Tabs } from "@mui/material";
import DeviceCatalogManager from "@/components/settings/DeviceCatalogManager";
import StatusManager from "@/components/settings/StatusManager";
import FinanceCategoriesManager from "@/components/settings/FinanceCategoriesManager";
import DocumentTemplatesManager from "@/components/settings/DocumentTemplatesManager";
import CompanySettingsManager from "@/components/settings/CompanySettingsManager";
import UsersManager from "@/components/settings/UsersManager";
import PluginSettingsHost from "@/components/settings/PluginSettingsHost";
import { useT } from "@/lib/i18n/context";
import type { PluginPanelData } from "@/lib/plugins/hooks";
import { hasFullAccess } from "@/lib/types";
import type {
  Group,
  Malfunction,
  EquipmentItem,
  TicketStatusRow,
  StatusTransition,
  DocumentTemplate,
  CompanySettings,
  AdminUser,
  Role,
  FinanceCategory,
} from "@/lib/types";

export default function SettingsView({
  groups,
  malfunctions,
  equipment,
  statuses,
  transitions,
  templates,
  company,
  financeCategories,
  pluginPanels = [],
  role,
  users = [],
}: {
  groups: Group[];
  malfunctions: Malfunction[];
  equipment: EquipmentItem[];
  statuses: TicketStatusRow[];
  transitions: StatusTransition[];
  templates: DocumentTemplate[];
  company: CompanySettings;
  financeCategories: FinanceCategory[];
  pluginPanels?: PluginPanelData[];
  role: Role;
  users?: AdminUser[];
}) {
  const T = useT();
  const isAdmin = role === "admin";
  // Technicians only get the directories tab.
  const canManage = hasFullAccess(role);
  const [tab, setTab] = useState(canManage ? "company" : "directories");

  return (
    <Box>
      <Paper>
        <Tabs
          value={tab}
          onChange={(_, v) => setTab(v)}
          variant="scrollable"
          scrollButtons="auto"
          allowScrollButtonsMobile
          sx={{ px: 2, borderBottom: "1px solid #e0e0e0" }}
        >
          {canManage && <Tab value="company" label={T.settings.tabs.company} />}
          <Tab value="directories" label={T.settings.tabs.directories} />
          {canManage && <Tab value="statuses" label={T.settings.tabs.statuses} />}
          {canManage && <Tab value="finances" label={T.settings.tabs.finances} />}
          {canManage && <Tab value="documents" label={T.settings.tabs.documents} />}
          {isAdmin && <Tab value="users" label={T.settings.tabs.users} />}
          {canManage && <Tab value="plugins" label={T.settings.tabs.plugins} />}
        </Tabs>
        <Box sx={{ p: 2 }}>
          {canManage && tab === "company" && <CompanySettingsManager company={company} />}
          {tab === "directories" && (
            <DeviceCatalogManager
              groups={groups}
              malfunctions={malfunctions}
              equipment={equipment}
            />
          )}
          {canManage && tab === "statuses" && (
            <StatusManager statuses={statuses} transitions={transitions} />
          )}
          {canManage && tab === "finances" && (
            <FinanceCategoriesManager categories={financeCategories} />
          )}
          {canManage && tab === "documents" && <DocumentTemplatesManager templates={templates} />}
          {isAdmin && tab === "users" && <UsersManager users={users} />}
          {canManage && tab === "plugins" && <PluginSettingsHost panels={pluginPanels} />}
        </Box>
      </Paper>
    </Box>
  );
}
