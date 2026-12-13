-- The checkout no longer collects or stores the transfer-source phone number.
ALTER TABLE public.gift_orders
  DROP COLUMN IF EXISTS transfer_phone;
