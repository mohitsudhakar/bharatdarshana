-- Migration: Add soft-delete, discount, and cancelled status support
-- Run in Supabase SQL Editor or via supabase migration

-- 1. Add deleted column for soft delete (null = not deleted, true = deleted)
ALTER TABLE public.invoice_submissions ADD COLUMN IF NOT EXISTS deleted boolean DEFAULT false;

-- 2. Add discount_percent column (default 10%)
ALTER TABLE public.invoice_submissions ADD COLUMN IF NOT EXISTS discount_percent numeric DEFAULT 10;

-- 3. Add cancelled status support (order_status can now be 'paid', 'delivered', 'cancelled')
-- No schema change needed — order_status is text. Just ensure it exists.
-- If order_status column doesn't exist yet, add it:
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'invoice_submissions' AND column_name = 'order_status'
  ) THEN
    ALTER TABLE public.invoice_submissions ADD COLUMN order_status text DEFAULT 'paid';
  END IF;
END $$;

-- 4. Update RLS to allow updates (for soft delete and status changes)
-- Drop existing update policy if it exists, then create
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE policyname = 'Anyone can update' AND tablename = 'invoice_submissions'
  ) THEN
    RAISE NOTICE 'Creating update policy...';
    CREATE POLICY "Anyone can update" ON public.invoice_submissions
      FOR UPDATE USING (true) WITH CHECK (true);
  END IF;
END $$;
