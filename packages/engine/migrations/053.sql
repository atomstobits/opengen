-- Forward migration 053: Allow explicit bounded timeout release evidence for
-- $0-hold BYOK unconfirmed submissions without weakening managed-slot release rules.
-- Preserves 001..052 immutability.

ALTER TABLE mr_dispatch_slots DROP CONSTRAINT IF EXISTS mr_dispatch_slots_release_evidence_check;
ALTER TABLE mr_dispatch_slots ADD CONSTRAINT mr_dispatch_slots_release_evidence_check
  CHECK (release_evidence IN ('confirmed_terminal','explicit_rejection','operator_reconciled','never_submitted_deadline','never_submitted_cancelled','byok_unconfirmed_timeout'));
