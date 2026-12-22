-- PoliteAsk — schedule the chase scheduler.
--
-- Run this ONCE in the Supabase SQL editor AFTER:
--   1. the init migration has been applied,
--   2. the chase-scheduler Edge Function is deployed,
--   3. the CRON_SECRET function secret has been set.
-- Replace <PROJECT_REF> and <CRON_SECRET> before running.
--
-- pg_cron + pg_net are free on Supabase; enabling them is a dashboard
-- step (Database -> Extensions) or the create extension lines below.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Every hour at :07. The function itself decides, per step, whether the
-- step's calendar day (UTC) has arrived, so hourly runs simply bound the
-- send delay; a daily run would work too.
select cron.schedule(
  'politeask-chase-hourly',
  '7 * * * *',
  $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/chase-scheduler',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', '<CRON_SECRET>'
    ),
    body := '{}'::jsonb
  );
  $$
);

-- To inspect runs later:
--   select * from cron.job;
--   select * from cron.job_run_details order by start_time desc limit 20;
-- To remove:
--   select cron.unschedule('politeask-chase-hourly');
