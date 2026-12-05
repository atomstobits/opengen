DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'mr_reconciliations'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%action%'
  LOOP
    EXECUTE format('ALTER TABLE mr_reconciliations DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE mr_reconciliations
  ADD CONSTRAINT mr_reconciliations_action_check
  CHECK (action IN ('resume', 'reject', 'settle', 'resolve', 'record-supplier-cost'));
