-- Store the phone number used for the transfer alongside the submitted receipt.
ALTER TABLE public.gift_orders
  ADD COLUMN IF NOT EXISTS transfer_phone text;

-- Keep checkout fields readable only through the existing verified-owner RLS policy.
ALTER TABLE public.gift_orders ENABLE ROW LEVEL SECURITY;
