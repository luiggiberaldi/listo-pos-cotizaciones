-- PRODUCCIÓN — copia de 335_staging_clientes_rif_normalizado_rollback.sql (ensayada en staging, Fase 8). Antes: apagar interruptores y volver a
-- publicar el servidor anterior; guardar los datos que esta vuelta atrás borra (ver guion de la Fase 9).
-- ============================================================================
-- 325_clientes_rif_normalizado_rollback.sql — Vuelta atrás exacta de la 325 (OP-2026-113 Fase 4).
-- Quita el índice único, el disparador, la columna y la función. Los clientes no se pierden.
-- ============================================================================
BEGIN;
DROP INDEX IF EXISTS public.clientes_cuenta_rif_normalizado_uniq;
DROP TRIGGER IF EXISTS trg_clientes_rif_normalizado ON public.clientes;
DROP FUNCTION IF EXISTS public.trg_clientes_rif_normalizado();
SELECT set_config('app.skip_audit_triggers', '1', true);
ALTER TABLE public.clientes DROP COLUMN IF EXISTS rif_normalizado;
DROP FUNCTION IF EXISTS public.op113_normalizar_rif(TEXT);
COMMIT;
