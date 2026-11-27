-- ============================================================
-- Nivorgo Supabase Schema — migrated from MongoDB
-- Run this in Supabase SQL Editor (Dashboard → SQL Editor)
-- ============================================================

-- ── Users ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.users (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL,
  email           text UNIQUE NOT NULL,
  password_hash   text NOT NULL,
  is_verified     boolean NOT NULL DEFAULT false,
  otp             text,
  street          text NOT NULL DEFAULT '',
  city            text NOT NULL DEFAULT '',
  zip_code        text NOT NULL DEFAULT '',
  state           text NOT NULL DEFAULT '',
  mobile_number   text NOT NULL DEFAULT '',
  cart            jsonb NOT NULL DEFAULT '[]',
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- ── Orders ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.orders (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid REFERENCES public.users(id) ON DELETE SET NULL,
  items            jsonb NOT NULL,
  total_amount     numeric(12, 2) NOT NULL,
  shipping_address jsonb NOT NULL DEFAULT '{}',
  status           text NOT NULL DEFAULT 'Pending',
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- ── Indexes ──────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_users_email  ON public.users(email);
CREATE INDEX IF NOT EXISTS idx_orders_user  ON public.orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders(status);

-- ── Row Level Security ────────────────────────────────────────
-- Enable RLS (all access goes through the service-role key in Edge Functions)
ALTER TABLE public.users  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

-- Drop any old policies first (safe to run multiple times)
DROP POLICY IF EXISTS "Service role bypass users"  ON public.users;
DROP POLICY IF EXISTS "Service role bypass orders" ON public.orders;

-- Only the service-role key (used inside Edge Functions) can touch rows.
-- The anon key / frontend CANNOT query these tables directly — all calls
-- must go through the Edge Function which uses the service-role key.
CREATE POLICY "Service role bypass users"
  ON public.users
  USING (auth.role() = 'service_role');

CREATE POLICY "Service role bypass orders"
  ON public.orders
  USING (auth.role() = 'service_role');

