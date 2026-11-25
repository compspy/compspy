-- New shop prices (Ross, 2026-11-25): Spy €39 and Spy Plus €89 a month, VAT included.
-- Yearly stays "2 months free" (10 x monthly). Agency is unchanged at €299.
update public.plans set price_month_eur = 39, price_year_eur = 390 where id = 'spy';
update public.plans set price_month_eur = 89, price_year_eur = 890 where id = 'spy_plus';
