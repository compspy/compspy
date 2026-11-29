-- The AI-only plans are now called Comp AI (Ross, 2026-11-29). Names only; ids, prices and limits stay.
update public.plans set name = 'Comp AI Basic'  where id = 'ai_basic';
update public.plans set name = 'Comp AI Plus'   where id = 'ai_plus';
update public.plans set name = 'Comp AI Agency' where id = 'ai_agency';
