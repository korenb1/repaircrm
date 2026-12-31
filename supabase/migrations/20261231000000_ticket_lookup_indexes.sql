-- ticket_totals and contact_balances look these columns up once per ticket / contact. Without an
-- index each lookup reads the whole table: over a second per page load at ~2,500 tickets.
create index if not exists ticket_items_ticket_id_idx on ticket_items (ticket_id);
create index if not exists payments_ticket_id_idx on payments (ticket_id);
create index if not exists payments_contact_id_idx on payments (contact_id);
create index if not exists tickets_client_id_idx on tickets (client_id);
