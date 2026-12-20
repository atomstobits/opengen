-- Forward migration 049: Persist explicit verified-zero-bill proof per rejected
-- attempt on `mr_attempts` so closing a never-dispatched fallback successor can
-- settle at $0 on both fee-bearing and non-fee managed jobs without treating
-- legacy unverified fallback attempts as refundable. Preserves 001..048 immutability.

ALTER TABLE mr_attempts
  ADD COLUMN IF NOT EXISTS verified_zero_bill boolean NOT NULL DEFAULT false;
