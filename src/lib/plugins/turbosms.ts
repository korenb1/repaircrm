// TurboSMS HTTP API client (https://turbosms.ua/en/api.html).
//
// Server-only: the API key must never reach the browser. The three provider
// methods the app needs are `send`, `status` and `balance`; callers pass the
// decrypted plugin config in. All endpoints return HTTP 200 even on logical
// failure, so the body's `response_code` is the source of truth.

export interface TurboSmsConfig {
  sender: string;
  api_key: string;
  show_balance?: boolean;
}

const BASE = "https://api.turbosms.ua";

export class TurboSmsError extends Error {
  code: number | string;
  constructor(code: number | string, message: string) {
    super(message);
    this.name = "TurboSmsError";
    this.code = code;
  }
}

export function isConfigured(
  config: Partial<TurboSmsConfig> | null | undefined,
): config is TurboSmsConfig {
  return Boolean(
    typeof config?.sender === "string" &&
      config.sender.trim() &&
      typeof config?.api_key === "string" &&
      config.api_key.trim(),
  );
}

// TurboSMS reports logical success either as 0 (plain OK) or in the 8xx
// SUCCESS_* range (800 SUCCESS_MESSAGE_SENT, 801 …, 802 partial accepted).
// Everything else (1xx required/input, 3xx invalid, 4xx refused) is an error.
export function isSuccessCode(code: number): boolean {
  return code === 0 || (code >= 800 && code < 900);
}

function authHeaders(apiKey: string): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey.trim()}`,
    "Content-Type": "application/json",
  };
}

// TurboSMS wants international format without "+" (380XXXXXXXXX). Contacts are
// stored E.164 ("+380501234567") or, historically, local ("0501234567").
export function toProviderPhone(raw: string | null | undefined): string | null {
  let digits = (raw ?? "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("00")) digits = digits.slice(2);
  // Local UA number: 0XX XXX XX XX -> 380 XX XXX XX XX.
  if (digits.length === 10 && digits.startsWith("0")) digits = `38${digits}`;
  if (digits.length < 10 || digits.length > 15) return null;
  return digits;
}

async function postJson(
  url: string,
  apiKey: string,
  body: unknown,
  timeoutMs?: number,
): Promise<any> {
  const res = await fetch(url, {
    method: "POST",
    headers: authHeaders(apiKey),
    body: JSON.stringify(body),
    cache: "no-store",
    // Only balance uses a timeout: the docs warn that a timed-out send may
    // still be accepted by the provider and retried into a duplicate.
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
  });
  if (!res.ok) {
    throw new TurboSmsError(res.status, `TurboSMS HTTP ${res.status}`);
  }
  const data = await res.json().catch(() => null);
  const code = Number(data?.response_code);
  if (!data || !Number.isFinite(code)) {
    throw new TurboSmsError("invalid_response", "Invalid TurboSMS response");
  }
  if (!isSuccessCode(code)) {
    throw new TurboSmsError(
      code,
      data.response_status || `TurboSMS error ${code}`,
    );
  }
  return data;
}

export interface SendRecipientResult {
  phone: string; // provider digits
  response_code: number;
  response_status: string;
  message_id: string | null;
}

export interface SendResult {
  response_code: number;
  response_status: string;
  results: SendRecipientResult[];
}

/**
 * `send` — deliver one text to one or more numbers.
 *
 * Sends are never retried with a timeout: TurboSMS accepts up to 5000
 * recipients per call and processes small batches inline before replying.
 */
export async function send(
  config: TurboSmsConfig,
  recipients: string[],
  text: string,
): Promise<SendResult> {
  const phones = Array.from(
    new Set(
      recipients
        .map(toProviderPhone)
        .filter((p): p is string => Boolean(p)),
    ),
  );
  if (!phones.length) {
    throw new TurboSmsError("no_recipients", "No valid recipient numbers");
  }
  if (!text.trim()) {
    throw new TurboSmsError("empty_text", "Message text is empty");
  }

  const data = await postJson(`${BASE}/message/send.json`, config.api_key, {
    recipients: phones,
    sms: { sender: config.sender.trim(), text },
  });

  const raw = Array.isArray(data.response_result) ? data.response_result : [];
  const results: SendRecipientResult[] = raw.map((r: any) => ({
    phone: String(r.phone ?? ""),
    response_code: Number(r.response_code ?? -1),
    response_status: String(r.response_status ?? ""),
    message_id: r.message_id ? String(r.message_id) : null,
  }));

  return {
    response_code: data.response_code,
    response_status: String(data.response_status ?? ""),
    results,
  };
}

export interface MessageStatus {
  message_id: string;
  recipient: string;
  status: string; // Queued | Accepted | Sent | Delivered | Read | Undelivered ...
  response_code: number;
  response_status: string;
  sent: string | null;
  updated: string | null;
  channel: string | null;
}

/** `status` — poll delivery state for previously sent message ids. */
export async function status(
  config: TurboSmsConfig,
  messageIds: string[],
): Promise<MessageStatus[]> {
  const ids = messageIds.filter(Boolean);
  if (!ids.length) return [];

  const data = await postJson(`${BASE}/message/status.json`, config.api_key, {
    messages: ids,
  });
  const raw = Array.isArray(data.response_result) ? data.response_result : [];
  return raw.map((r: any) => ({
    message_id: String(r.message_id ?? ""),
    recipient: String(r.recipient ?? ""),
    status: String(r.status ?? ""),
    response_code: Number(r.response_code ?? -1),
    response_status: String(r.response_status ?? ""),
    sent: r.sent ?? null,
    updated: r.updated ?? null,
    channel: r.channel ?? null,
  }));
}

/**
 * `balance` — account balance in the account's local currency.
 * Used by the Tickets-page card; callers decide whether to surface it.
 */
export async function balance(config: TurboSmsConfig): Promise<number> {
  const data = await postJson(
    `${BASE}/user/balance.json`,
    config.api_key,
    {},
    5000,
  );
  const raw = data.response_result?.balance;
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new TurboSmsError("invalid_balance", "Invalid balance response");
  }
  return value;
}

// Map a provider delivery label onto our stored status bucket.
export function mapDeliveryStatus(
  providerStatus: string,
): "sent" | "delivered" | "undelivered" {
  switch (providerStatus) {
    case "Delivered":
    case "Read":
      return "delivered";
    case "Undelivered":
    case "Rejected":
    case "Expired":
    case "Failed":
    case "Cancelled":
      return "undelivered";
    default:
      return "sent";
  }
}
