import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTurboSmsBalance } from "@/lib/plugins/turbosms-service";
import { getUser } from "@/lib/auth-server";
import TicketsTable from "@/components/tickets/TicketsTable";
import type { TicketFilter, TicketRow, TicketTotals } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function WorkflowsPage() {
  const supabase = await createClient();

  const user = await getUser();

  const { data: tickets } = await supabase
    .from("tickets")
    .select(
      `*,
       group:groups(name),
       brand:brands(name),
       model:models(name),
       modification:modifications(name),
       client:contacts(id,first_name,last_name,phone),
       manager:profiles!tickets_manager_id_fkey(id,full_name,avatar_path),
       technician:profiles!tickets_technician_id_fkey(id,full_name,avatar_path),
       items:ticket_items(technician:profiles(id,full_name,avatar_path))`,
    )
    .order("id", { ascending: false });

  const { data: totals } = await supabase.from("ticket_totals").select("*");
  const totalsMap = new Map<number, TicketTotals>(
    (totals ?? []).map((t) => [t.ticket_id, t]),
  );

  const rows: TicketRow[] = (tickets ?? []).map((t: any) => ({
    ...t,
    price: totalsMap.get(t.id)?.price ?? 0,
    paid: totalsMap.get(t.id)?.paid ?? 0,
  }));

  // Saved filters visible to this user (own + shared, enforced by RLS).
  const { data: savedFilters } = await supabase
    .from("ticket_filters")
    .select("*")
    .order("created_at");

  // TurboSMS balance card: only when the plugin is enabled and the admin opted
  // to show it. Provider failures degrade to a hidden card, never a page error.
  let smsBalance: number | null = null;
  try {
    const sms = await getTurboSmsBalance(createAdminClient());
    if (sms.enabled && sms.showBalance) smsBalance = sms.balance;
  } catch {
    /* plugin/table unavailable — hide the card */
  }

  return (
    <TicketsTable
      rows={rows}
      currentUserId={user?.id ?? null}
      savedFilters={(savedFilters ?? []) as TicketFilter[]}
      smsBalance={smsBalance}
    />
  );
}
