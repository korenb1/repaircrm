-- Optional margin on top of a service's cost price. When set, the settings
-- dialog derives price from it; null = the price is entered by hand.
alter table service_catalog
  add column margin      numeric check (margin >= 0),
  add column margin_type text not null default 'percent'
    check (margin_type in ('percent', 'fixed'));
