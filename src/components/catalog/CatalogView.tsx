"use client";
import { useState } from "react";
import { Box, Paper, Tab, Tabs } from "@mui/material";
import CatalogManager from "@/components/catalog/CatalogManager";
import { useT } from "@/lib/i18n/context";
import type { Bundle, ServiceCatalogItem, ServiceCategory } from "@/lib/types";

export default function CatalogView({
  items,
  bundles,
  categories,
}: {
  items: ServiceCatalogItem[];
  bundles: Bundle[];
  categories: ServiceCategory[];
}) {
  const T = useT();
  const [tab, setTab] = useState<ServiceCategory["kind"]>("service");

  return (
    <Paper>
      <Tabs
        value={tab}
        onChange={(_, v) => setTab(v)}
        variant="scrollable"
        scrollButtons="auto"
        allowScrollButtonsMobile
        sx={{ px: 2, borderBottom: "1px solid #e0e0e0" }}
      >
        <Tab value="service" label={T.catalog.tabs.services} />
        <Tab value="product" label={T.catalog.tabs.products} />
        <Tab value="bundle" label={T.catalog.tabs.bundles} />
      </Tabs>
      <Box sx={{ p: 2 }}>
        <CatalogManager key={tab} kind={tab} items={items} bundles={bundles} categories={categories} />
      </Box>
    </Paper>
  );
}
