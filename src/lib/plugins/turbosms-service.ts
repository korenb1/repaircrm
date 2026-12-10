// Server-side orchestration for the TurboSMS plugin: read plugin config,
// resolve a ticket's contact numbers, send a template, log per-recipient
// results into sms_messages + ticket_events, and refresh delivery statuses.
//
// Always called with the service-role client: `plugins.config` holds the API
// key and is admin-only under RLS, while status notifications must work for
// any signed-in user who moves a ticket.

import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeLocale } from "@/lib/i18n";
import {
  renderSmsTemplate,
  type TemplateContext,
} from "@/lib/document-variables";
import {
  balance,
  isConfigured,
  isSuccessCode,
  mapDeliveryStatus,
  send,
  status as fetchStatus,
  toProviderPhone,
  TurboSmsError,
  type TurboSmsConfig,
} from "@/lib/plugins/turbosms";
import type { SmsTemplate, TurboSmsPlugin } from "@/lib/types";

export const TURBOSMS_PLUGIN_KEY = "turbosms";

export async function loadTurboSmsPlugin(
  admin: SupabaseClient,
): Promise<TurboSmsPlugin | null> {
  const { data } = await admin
    .from("plugins")
    .select("*")
    .eq("key", TURBOSMS_PLUGIN_KEY)
    .maybeSingle();
  if (!data) return null;
  return {
    ...data,
    config: (data.config ?? {}) as TurboSmsPlugin["config"],
  } as TurboSmsPlugin;
}

export async function loadTurboSmsConfig(
  admin: SupabaseClient,
): Promise<TurboSmsConfig | null> {
  const plugin = await loadTurboSmsPlugin(admin);
  if (!plugin?.enabled) return null;
  return isConfigured(plugin.config) ? (plugin.config as TurboSmsConfig) : null;
}

export interface TicketRecipient {
  phone: string; // stored form (E.164 when possible)
  contactId: number | null;
}

// The ticket's client plus every phone on that contact, de-duplicated.
export async function getTicketRecipients(
  admin: SupabaseClient,
  ticketId: number,
): Promise<TicketRecipient[]> {
  const { data: ticket } = await admin
    .from("tickets")
    .select("id, client_id")
    .eq("id", ticketId)
    .maybeSingle();
  if (!ticket?.client_id) return [];

  const [{ data: contact }, { data: phones }] = await Promise.all([
    admin.from("contacts").select("id, phone").eq("id", ticket.client_id).maybeSingle(),
    admin
      .from("contact_phones")
      .select("phone")
      .eq("contact_id", ticket.client_id)
      .order("sort_order"),
  ]);

  const seen = new Set<string>();
  const recipients: TicketRecipient[] = [];
  for (const raw of [contact?.phone, ...(phones ?? []).map((p: any) => p.phone)]) {
    const providerPhone = toProviderPhone(raw);
    if (!providerPhone || seen.has(providerPhone)) continue;
    seen.add(providerPhone);
    recipients.push({ phone: String(raw), contactId: ticket.client_id });
  }
  return recipients;
}

export interface SmsDeliverySummary {
  sent: number;
  failed: number;
  skipped?: "no_recipients" | "not_configured" | "disabled";
}

// Insert one sms_messages row + its timeline event, then link them.
async function logMessage(
  admin: SupabaseClient,
  args: {
    ticketId: number;
    contactId: number | null;
    template: Pick<SmsTemplate, "id" | "name" | "message">;
    body: string;
    phone: string;
    status: "sent" | "failed";
    providerMessageId?: string | null;
    providerStatus?: string | null;
    error?: string | null;
  },
): Promise<void> {
  const { data: msg } = await admin
    .from("sms_messages")
    .insert({
      ticket_id: args.ticketId,
      contact_id: args.contactId,
      template_id: args.template.id,
      phone: args.phone,
      body: args.body,
      provider_message_id: args.providerMessageId ?? null,
      status: args.status,
      provider_status: args.providerStatus ?? null,
      error: args.error ?? null,
    })
    .select("id")
    .single();

  const { data: event } = await admin
    .from("ticket_events")
    .insert({
      ticket_id: args.ticketId,
      kind: "sms",
      // ticket_events.summary is NOT NULL with no default; trigger-logged events
      // store prose, ours store structured meta and compose text in the UI.
      summary: "",
      meta: {
        sms_id: msg?.id ?? null,
        phone: args.phone,
        status: args.status,
        template: args.template.name,
        error: args.error ?? null,
      },
    })
    .select("id")
    .single();

  if (msg?.id && event?.id) {
    await admin.from("sms_messages").update({ event_id: event.id }).eq("id", msg.id);
  }
}

// Loads everything a template can reference for one ticket (same data the
// printed documents use) so SMS bodies can carry `{{order.number}}` etc.
async function buildTicketTemplateContext(
  admin: SupabaseClient,
  ticketId: number,
): Promise<TemplateContext | null> {
  const { data: ticket } = await admin
    .from("tickets")
    .select(
      `*,
       group:groups(name),
       brand:brands(name),
       model:models(name),
       modification:modifications(name),
       client:contacts(id,first_name,last_name,phone,email,address),
       manager:profiles!tickets_manager_id_fkey(full_name),
       technician:profiles!tickets_technician_id_fkey(full_name)`,
    )
    .eq("id", ticketId)
    .maybeSingle();
  if (!ticket) return null;

  const [
    { data: items },
    { data: payments },
    { data: company },
    { data: statuses },
    { data: manager },
  ] = await Promise.all([
    admin.from("ticket_items").select("*").eq("ticket_id", ticketId),
    admin.from("payments").select("kind, amount").eq("ticket_id", ticketId),
    admin
      .from("company_settings")
      .select("name, address, phone, email, additional_info, logo_path")
      .eq("id", 1)
      .maybeSingle(),
    admin.from("ticket_statuses").select("key, label"),
    ticket.manager_id
      ? admin
          .from("profiles")
          .select("language, currency")
          .eq("id", ticket.manager_id)
          .maybeSingle()
      : Promise.resolve({ data: null } as { data: any }),
  ]);

  const statusLabels = Object.fromEntries(
    (statuses ?? []).map((s: any) => [s.key, s.label]),
  );
  const paid = (payments ?? [])
    .filter((p: any) => p.kind === "payment" || p.kind === "prepayment")
    .reduce((sum: number, p: any) => sum + Number(p.amount), 0);
  const logoUrl = company?.logo_path
    ? admin.storage.from("company-files").getPublicUrl(company.logo_path).data.publicUrl
    : null;

  return {
    ticket: ticket as any,
    items: (items ?? []) as any,
    paid,
    currency: manager?.currency ?? undefined,
    locale: manager?.language ? normalizeLocale(manager.language) : undefined,
    statusLabels,
    company: company
      ? {
          name: company.name,
          address: company.address,
          phone: company.phone,
          email: company.email,
          info: company.additional_info,
          logoUrl,
        }
      : undefined,
  };
}

/**
 * Send a template to every number on the ticket's client and record the
 * outcome for each recipient. Provider-level refusals become `failed` rows so
 * the timeline shows them; config/network errors still record failures and are
 * reported through the summary rather than thrown.
 */
export async function sendTemplateToTicket(
  admin: SupabaseClient,
  ticketId: number,
  template: Pick<SmsTemplate, "id" | "name" | "message">,
): Promise<SmsDeliverySummary> {
  const plugin = await loadTurboSmsPlugin(admin);
  if (!plugin?.enabled) return { sent: 0, failed: 0, skipped: "disabled" };
  if (!isConfigured(plugin.config)) {
    return { sent: 0, failed: 0, skipped: "not_configured" };
  }

  const recipients = await getTicketRecipients(admin, ticketId);
  if (!recipients.length) return { sent: 0, failed: 0, skipped: "no_recipients" };

  // Substitute `{{...}}` tokens against this ticket before sending and before
  // storing the body, so the log reflects exactly what the client received.
  const context = await buildTicketTemplateContext(admin, ticketId);
  const body = context ? renderSmsTemplate(template.message, context) : template.message;

  let providerResults: Awaited<ReturnType<typeof send>>["results"] = [];
  let sendError: string | null = null;
  try {
    const res = await send(
      plugin.config as TurboSmsConfig,
      recipients.map((r) => r.phone),
      body,
    );
    providerResults = res.results;
  } catch (err) {
    sendError = err instanceof Error ? err.message : String(err);
  }

  let sent = 0;
  let failed = 0;
  const byPhone = new Map(providerResults.map((r) => [r.phone, r]));

  for (const recipient of recipients) {
    const providerPhone = toProviderPhone(recipient.phone)!;
    const result = byPhone.get(providerPhone);
    const ok = Boolean(
      result && isSuccessCode(result.response_code) && result.message_id,
    );
    if (ok) sent++;
    else failed++;
    await logMessage(admin, {
      ticketId,
      contactId: recipient.contactId,
      template,
      body,
      phone: recipient.phone,
      status: ok ? "sent" : "failed",
      providerMessageId: result?.message_id ?? null,
      providerStatus: result?.response_status ?? (sendError ? "Error" : null),
      error: ok
        ? null
        : sendError ??
          result?.response_status ??
          (result ? `TurboSMS code ${result.response_code}` : "No provider response"),
    });
  }

  return { sent, failed };
}

// Re-poll provider status for a ticket's in-flight messages (or explicit ids)
// and mirror the result into sms_messages + the timeline event meta.
export async function refreshSmsStatuses(
  admin: SupabaseClient,
  filter: { ticketId?: number; messageIds?: number[] },
): Promise<{ checked: number; updated: number }> {
  const config = await loadTurboSmsConfig(admin);
  if (!config) return { checked: 0, updated: 0 };

  let query = admin
    .from("sms_messages")
    .select("id, provider_message_id, event_id")
    .in("status", ["pending", "sent"])
    .not("provider_message_id", "is", null);
  if (filter.messageIds?.length) query = query.in("id", filter.messageIds);
  else if (filter.ticketId != null) query = query.eq("ticket_id", filter.ticketId);

  const { data: rows } = await query.limit(100);
  const messages = (rows ?? []).filter((r: any) => r.provider_message_id);
  if (!messages.length) return { checked: 0, updated: 0 };

  const providerStatuses = await fetchStatus(
    config,
    messages.map((m: any) => m.provider_message_id as string),
  );
  const byProviderId = new Map(providerStatuses.map((s) => [s.message_id, s]));

  let updated = 0;
  for (const row of messages as any[]) {
    const ps = byProviderId.get(row.provider_message_id);
    if (!ps) continue;
    const nextStatus = mapDeliveryStatus(ps.status);
    const { error } = await admin
      .from("sms_messages")
      .update({ status: nextStatus, provider_status: ps.status })
      .eq("id", row.id);
    if (error) continue;

    if (row.event_id) {
      const { data: event } = await admin
        .from("ticket_events")
        .select("meta")
        .eq("id", row.event_id)
        .maybeSingle();
      await admin
        .from("ticket_events")
        .update({
          meta: {
            ...((event?.meta ?? {}) as Record<string, unknown>),
            status: nextStatus,
            provider_status: ps.status,
          },
        })
        .eq("id", row.event_id);
    }
    updated++;
  }

  return { checked: messages.length, updated };
}

// Mapping lookup + send, invoked after a ticket status change.
export async function notifyTicketStatus(
  admin: SupabaseClient,
  ticketId: number,
  statusKey: string,
): Promise<SmsDeliverySummary & { templateId?: number }> {
  const { data: ticket } = await admin
    .from("tickets")
    .select("id, status")
    .eq("id", ticketId)
    .maybeSingle();
  // The client flips status then calls us; guard against stale/duplicate calls.
  if (!ticket || ticket.status !== statusKey) return { sent: 0, failed: 0 };

  const { data: mapping } = await admin
    .from("status_sms_templates")
    .select("template_id")
    .eq("status_key", statusKey)
    .maybeSingle();
  if (!mapping?.template_id) return { sent: 0, failed: 0 };

  const { data: template } = await admin
    .from("sms_templates")
    .select("id, name, message")
    .eq("id", mapping.template_id)
    .maybeSingle();
  if (!template) return { sent: 0, failed: 0 };

  const summary = await sendTemplateToTicket(admin, ticketId, template);
  return { ...summary, templateId: template.id };
}

// Balance for the Tickets page card. Returns null when the plugin is off or
// unconfigured; provider errors also degrade to null instead of failing the
// page.
export async function getTurboSmsBalance(
  admin: SupabaseClient,
): Promise<{ enabled: boolean; showBalance: boolean; balance: number | null }> {
  const plugin = await loadTurboSmsPlugin(admin);
  const enabled = Boolean(plugin?.enabled);
  const showBalance = Boolean(plugin?.config?.show_balance);
  if (!enabled || !isConfigured(plugin?.config)) {
    return { enabled, showBalance, balance: null };
  }
  try {
    const value = await balance(plugin!.config as TurboSmsConfig);
    return { enabled, showBalance, balance: value };
  } catch {
    return { enabled, showBalance, balance: null };
  }
}

export { TurboSmsError };
