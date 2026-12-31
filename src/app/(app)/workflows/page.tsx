import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getPluginWorkflowCards } from "@/lib/plugins/hooks";
import { getUser } from "@/lib/auth-server";
import TicketsTable from "@/components/tickets/TicketsTable";
import type { TicketFilter, TicketRow, TicketTotals } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function WorkflowsPage() {
  const supabase = await createClient();

  const [user, { data: tickets }, { data: totals }, { data: savedFilters }, pluginCards] =
    await Promise.all([
      getUser(),
      // Every ticket goes to the browser, so select only what TicketsTable reads.
      supabase
        .from("tickets")
        .select(
          `id, number, status, group_id, brand_id, model_id, technician_id,
           sn_imei, malfunction, est_price, due_date, created_at,
           group:groups(name),
           brand:brands(name),
           model:models(name),
           client:contacts(id,first_name,last_name,phone),
           manager:profiles!tickets_manager_id_fkey(id,full_name,avatar_path),
           technician:profiles!tickets_technician_id_fkey(id,full_name,avatar_path),
           items:ticket_items(technician:profiles(id,full_name,avatar_path))`,
        )
        .order("id", { ascending: false }),
      supabase.from("ticket_totals").select("*"),
      // Saved filters visible to this user (own + shared, enforced by RLS).
      supabase.from("ticket_filters").select("*").order("created_at"),
      // Cards contributed by installed plugins (balance, counters). A failing
      // plugin hides its card instead of breaking the page.
      getPluginWorkflowCards(createAdminClient()),
    ]);

  const totalsMap = new Map<number, TicketTotals>(
    (totals ?? []).map((t) => [t.ticket_id, t]),
  );

  const rows: TicketRow[] = (tickets ?? []).map((t: any) => ({
    ...t,
    price: totalsMap.get(t.id)?.price ?? 0,
    paid: totalsMap.get(t.id)?.paid ?? 0,
  }));

  return (
    <TicketsTable
      rows={rows}
      currentUserId={user?.id ?? null}
      savedFilters={(savedFilters ?? []) as TicketFilter[]}
      pluginCards={pluginCards}
    />
  );
}
