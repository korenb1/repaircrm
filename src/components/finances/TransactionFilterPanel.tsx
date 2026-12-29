"use client";
import { Grid, MenuItem, TextField } from "@mui/material";
import { CategorySelect } from "@/components/tickets/TicketFilterPanel";
import { DATE_PRESETS } from "@/lib/datePresets";
import { useT } from "@/lib/i18n/context";
import type { FinanceCategory } from "@/lib/types";

export interface TxFilter {
  period: string;
  categoryIds: number[];
}

export default function TransactionFilterPanel({
  value,
  categories,
  onChange,
}: {
  value: TxFilter;
  categories: FinanceCategory[];
  onChange: (f: TxFilter) => void;
}) {
  const T = useT();
  return (
    <Grid container spacing={2} sx={{ py: 2 }}>
      <Grid size={{ xs: 12, sm: 6, md: 3 }}>
        <TextField
          select
          size="small"
          label={T.finances.filterPanel.period}
          value={value.period}
          onChange={(e) => onChange({ ...value, period: e.target.value })}
          fullWidth
        >
          {DATE_PRESETS.map((p) => (
            <MenuItem key={p} value={p}>
              {T.datePresets[p]}
            </MenuItem>
          ))}
        </TextField>
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 3 }}>
        <CategorySelect<number>
          label={T.finances.filterPanel.category}
          options={categories}
          selected={value.categoryIds}
          onChange={(categoryIds) => onChange({ ...value, categoryIds })}
        />
      </Grid>
    </Grid>
  );
}
