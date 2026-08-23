"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Box,
  Button,
  IconButton,
  List,
  ListItemButton,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import EditIcon from "@mui/icons-material/Edit";
import DeleteIcon from "@mui/icons-material/Delete";
import CatalogIoButtons from "@/components/settings/CatalogIoButtons";
import { createClient } from "@/lib/supabase/client";
import { useT } from "@/lib/i18n/context";
import { fmt } from "@/lib/i18n";
import {
  exportDeviceCatalog,
  exportElements,
  importDeviceCatalog,
  importElements,
  type ElementsTable,
  type ImportResult,
} from "@/lib/catalog-io";
import type { EquipmentItem, Group, Malfunction } from "@/lib/types";

interface Row {
  id: number;
  name: string;
}

function CatalogColumn({
  title,
  rows,
  selectedId,
  onSelect,
  onAdd,
  onRename,
  onDelete,
  disabled = false,
  placeholder,
  headerAction,
}: {
  title: string;
  rows: Row[];
  selectedId: number | null;
  onSelect: (id: number) => void;
  onAdd: (name: string) => Promise<void>;
  onRename: (id: number, name: string) => Promise<void>;
  onDelete: (row: Row) => Promise<void>;
  disabled?: boolean;
  placeholder?: string;
  // Rendered on the right of the column title — used for Import/Export.
  headerAction?: React.ReactNode;
}) {
  const T = useT();
  const [adding, setAdding] = useState("");
  const [busy, setBusy] = useState(false);

  async function add() {
    const name = adding.trim();
    if (!name) return;
    setBusy(true);
    await onAdd(name);
    setBusy(false);
    setAdding("");
  }

  return (
    <Box
      sx={{
        flex: 1,
        minWidth: 0,
        border: "1px solid #e0e0e0",
        borderRadius: 1,
        display: "flex",
        flexDirection: "column",
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Stack
        direction="row"
        sx={{
          px: 1.5,
          py: headerAction ? 0.5 : 1,
          minHeight: 40,
          alignItems: "center",
          borderBottom: "1px solid #e0e0e0",
        }}
      >
        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
          {title}
        </Typography>
        {headerAction && (
          <>
            <Box sx={{ flexGrow: 1 }} />
            {headerAction}
          </>
        )}
      </Stack>
      <List dense sx={{ flex: 1, overflowY: "auto", maxHeight: 360, py: 0 }}>
        {rows.length === 0 ? (
          <Typography
            variant="caption"
            sx={{ display: "block", px: 1.5, py: 2, color: "text.secondary" }}
          >
            {disabled ? placeholder : "—"}
          </Typography>
        ) : (
          rows.map((row) => (
            <ListItemButton
              key={row.id}
              selected={row.id === selectedId}
              onClick={() => onSelect(row.id)}
              sx={{ pr: 0.5 }}
            >
              <Box sx={{ flexGrow: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>
                {row.name}
              </Box>
              <IconButton
                size="small"
                onClick={(e) => {
                  e.stopPropagation();
                  const next = window.prompt(T.settings.catalog.newName, row.name);
                  if (next && next.trim() && next.trim() !== row.name) {
                    onRename(row.id, next.trim());
                  }
                }}
              >
                <EditIcon fontSize="inherit" />
              </IconButton>
              <IconButton
                size="small"
                onClick={(e) => {
                  e.stopPropagation();
                  if (
                    window.confirm(
                      T.settings.catalog.deleteConfirm.replace("{name}", row.name),
                    )
                  ) {
                    onDelete(row);
                  }
                }}
              >
                <DeleteIcon fontSize="inherit" />
              </IconButton>
            </ListItemButton>
          ))
        )}
      </List>
      {!disabled && (
        <Stack direction="row" spacing={1} sx={{ p: 1, borderTop: "1px solid #e0e0e0" }}>
          <TextField
            size="small"
            fullWidth
            placeholder={T.settings.catalog.newName}
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") add();
            }}
          />
          <Button
            size="small"
            variant="contained"
            disabled={busy || !adding.trim()}
            onClick={add}
            sx={{ minWidth: 0, px: 1 }}
          >
            <AddIcon fontSize="small" />
          </Button>
        </Stack>
      )}
    </Box>
  );
}

export default function DeviceCatalogManager({
  groups,
  malfunctions,
  equipment,
}: {
  groups: Group[];
  malfunctions: Malfunction[];
  equipment: EquipmentItem[];
}) {
  const T = useT();
  const router = useRouter();
  const supabase = createClient();

  const [groupId, setGroupId] = useState<number | null>(null);
  const [brandId, setBrandId] = useState<number | null>(null);
  const [modelId, setModelId] = useState<number | null>(null);

  const [brands, setBrands] = useState<Row[]>([]);
  const [models, setModels] = useState<Row[]>([]);
  const [mods, setMods] = useState<Row[]>([]);

  useEffect(() => {
    let active = true;
    if (!groupId) {
      setBrands([]);
      return;
    }
    supabase
      .from("brands")
      .select("id,name")
      .eq("group_id", groupId)
      .order("name")
      .then(({ data }) => active && setBrands(data ?? []));
    return () => {
      active = false;
    };
  }, [groupId]);

  useEffect(() => {
    let active = true;
    if (!brandId) {
      setModels([]);
      return;
    }
    supabase
      .from("models")
      .select("id,name")
      .eq("brand_id", brandId)
      .order("name")
      .then(({ data }) => active && setModels(data ?? []));
    return () => {
      active = false;
    };
  }, [brandId]);

  useEffect(() => {
    let active = true;
    if (!modelId) {
      setMods([]);
      return;
    }
    supabase
      .from("modifications")
      .select("id,name")
      .eq("model_id", modelId)
      .order("name")
      .then(({ data }) => active && setMods(data ?? []));
    return () => {
      active = false;
    };
  }, [modelId]);

  async function reloadBrands(gid: number) {
    const { data } = await supabase
      .from("brands")
      .select("id,name")
      .eq("group_id", gid)
      .order("name");
    setBrands(data ?? []);
  }
  async function reloadModels(bid: number) {
    const { data } = await supabase
      .from("models")
      .select("id,name")
      .eq("brand_id", bid)
      .order("name");
    setModels(data ?? []);
  }
  async function reloadMods(mid: number) {
    const { data } = await supabase
      .from("modifications")
      .select("id,name")
      .eq("model_id", mid)
      .order("name");
    setMods(data ?? []);
  }

  // Malfunctions / equipment are server-rendered props, so a refresh is all
  // that's needed to show what the import added.
  async function importListAndRefresh(table: ElementsTable, matrix: string[][]) {
    const result = await importElements(supabase, table, matrix);
    router.refresh();
    return result;
  }

  function elementsMessage(r: ImportResult) {
    const added = r.inserted.elements ?? 0;
    return added === 0
      ? T.settings.io.nothingNew
      : fmt(T.settings.io.importedElements, { inserted: added, rows: r.rows });
  }

  function devicesMessage(r: ImportResult) {
    const total =
      (r.inserted.groups ?? 0) +
      (r.inserted.brands ?? 0) +
      (r.inserted.models ?? 0) +
      (r.inserted.modifications ?? 0);
    return total === 0
      ? T.settings.io.nothingNew
      : fmt(T.settings.io.importedDevices, {
          groups: r.inserted.groups ?? 0,
          brands: r.inserted.brands ?? 0,
          models: r.inserted.models ?? 0,
          modifications: r.inserted.modifications ?? 0,
        });
  }

  return (
    <Stack spacing={3}>
      <Box>
        <Stack
          direction="row"
          spacing={1}
          sx={{ alignItems: "center", mb: 1.5, flexWrap: "wrap", rowGap: 1 }}
        >
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
            {T.settings.directory.devices}
          </Typography>
          <Box sx={{ flexGrow: 1 }} />
          <CatalogIoButtons
            fileBase="device-catalog"
            sheetName={T.settings.directory.devices}
            headers={[
              T.settings.io.cols.group,
              T.settings.io.cols.brand,
              T.settings.io.cols.model,
              T.settings.io.cols.modification,
            ]}
            onExport={() => exportDeviceCatalog(supabase)}
            onImport={async (matrix) => {
              const result = await importDeviceCatalog(supabase, matrix);
              // Re-read whatever level is currently open, then refresh the
              // server-rendered groups column.
              if (groupId) await reloadBrands(groupId);
              if (brandId) await reloadModels(brandId);
              if (modelId) await reloadMods(modelId);
              router.refresh();
              return result;
            }}
            formatImported={(r) => devicesMessage(r)}
          />
        </Stack>
        <Stack
          direction={{ xs: "column", md: "row" }}
          spacing={1.5}
          sx={{ alignItems: "stretch" }}
        >
          <CatalogColumn
            title={T.settings.catalog.groups}
            rows={groups}
            selectedId={groupId}
            onSelect={(id) => {
              setGroupId(id);
              setBrandId(null);
              setModelId(null);
            }}
            onAdd={async (name) => {
              await supabase.from("groups").insert({ name });
              router.refresh();
            }}
            onRename={async (id, name) => {
              await supabase.from("groups").update({ name }).eq("id", id);
              router.refresh();
            }}
            onDelete={async (row) => {
              await supabase.from("groups").delete().eq("id", row.id);
              if (groupId === row.id) {
                setGroupId(null);
                setBrandId(null);
                setModelId(null);
              }
              router.refresh();
            }}
          />
          <CatalogColumn
            title={T.settings.catalog.brands}
            rows={brands}
            selectedId={brandId}
            disabled={!groupId}
            placeholder={T.settings.catalog.pickGroup}
            onSelect={(id) => {
              setBrandId(id);
              setModelId(null);
            }}
            onAdd={async (name) => {
              await supabase.from("brands").insert({ group_id: groupId, name });
              if (groupId) reloadBrands(groupId);
            }}
            onRename={async (id, name) => {
              await supabase.from("brands").update({ name }).eq("id", id);
              if (groupId) reloadBrands(groupId);
            }}
            onDelete={async (row) => {
              await supabase.from("brands").delete().eq("id", row.id);
              if (brandId === row.id) {
                setBrandId(null);
                setModelId(null);
              }
              if (groupId) reloadBrands(groupId);
            }}
          />
          <CatalogColumn
            title={T.settings.catalog.models}
            rows={models}
            selectedId={modelId}
            disabled={!brandId}
            placeholder={T.settings.catalog.pickBrand}
            onSelect={(id) => setModelId(id)}
            onAdd={async (name) => {
              await supabase.from("models").insert({ brand_id: brandId, name });
              if (brandId) reloadModels(brandId);
            }}
            onRename={async (id, name) => {
              await supabase.from("models").update({ name }).eq("id", id);
              if (brandId) reloadModels(brandId);
            }}
            onDelete={async (row) => {
              await supabase.from("models").delete().eq("id", row.id);
              if (modelId === row.id) setModelId(null);
              if (brandId) reloadModels(brandId);
            }}
          />
          <CatalogColumn
            title={T.settings.catalog.modifications}
            rows={mods}
            selectedId={null}
            disabled={!modelId}
            placeholder={T.settings.catalog.pickModel}
            onSelect={() => {}}
            onAdd={async (name) => {
              await supabase.from("modifications").insert({ model_id: modelId, name });
              if (modelId) reloadMods(modelId);
            }}
            onRename={async (id, name) => {
              await supabase.from("modifications").update({ name }).eq("id", id);
              if (modelId) reloadMods(modelId);
            }}
            onDelete={async (row) => {
              await supabase.from("modifications").delete().eq("id", row.id);
              if (modelId) reloadMods(modelId);
            }}
          />
        </Stack>
      </Box>

      <Box>
        <Stack
          direction={{ xs: "column", md: "row" }}
          spacing={1.5}
          sx={{ alignItems: "stretch" }}
        >
          <CatalogColumn
            title={T.settings.directory.malfunctions}
            rows={malfunctions}
            selectedId={null}
            headerAction={
              <CatalogIoButtons
                fileBase="malfunctions"
                sheetName={T.settings.directory.malfunctions}
                headers={[T.settings.io.cols.elements]}
                onExport={() => exportElements(supabase, "malfunctions")}
                onImport={(matrix) => importListAndRefresh("malfunctions", matrix)}
                formatImported={elementsMessage}
              />
            }
            onSelect={() => {}}
            onAdd={async (name) => {
              await supabase.from("malfunctions").insert({ name });
              router.refresh();
            }}
            onRename={async (id, name) => {
              await supabase.from("malfunctions").update({ name }).eq("id", id);
              router.refresh();
            }}
            onDelete={async (row) => {
              await supabase.from("malfunctions").delete().eq("id", row.id);
              router.refresh();
            }}
          />
          <CatalogColumn
            title={T.settings.directory.equipment}
            rows={equipment}
            selectedId={null}
            headerAction={
              <CatalogIoButtons
                fileBase="equipment"
                sheetName={T.settings.directory.equipment}
                headers={[T.settings.io.cols.elements]}
                onExport={() => exportElements(supabase, "equipment_items")}
                onImport={(matrix) => importListAndRefresh("equipment_items", matrix)}
                formatImported={elementsMessage}
              />
            }
            onSelect={() => {}}
            onAdd={async (name) => {
              await supabase.from("equipment_items").insert({ name });
              router.refresh();
            }}
            onRename={async (id, name) => {
              await supabase.from("equipment_items").update({ name }).eq("id", id);
              router.refresh();
            }}
            onDelete={async (row) => {
              await supabase.from("equipment_items").delete().eq("id", row.id);
              router.refresh();
            }}
          />
        </Stack>
      </Box>
    </Stack>
  );
}
