-- A Step 09 branch retains both earlier dedicated assignments.
ALTER TABLE public.tenants DROP CONSTRAINT tenants_binding_check;
ALTER TABLE public.tenants ADD CONSTRAINT tenants_binding_check
  CHECK ((tier = 'shared' AND binding_name = 'HYPERDRIVE') OR
         (tier = 'dedicated' AND binding_name IN (
           'HYPERDRIVE_ENTERPRISE', 'HYPERDRIVE_ENTERPRISE_STEP_08', 'HYPERDRIVE_ENTERPRISE_STEP_09'
         )));
