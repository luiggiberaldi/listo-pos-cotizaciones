-- PRODUCCIÓN — copia de 336_staging_clientes_parecidos_rollback.sql (ensayada en staging, Fase 8). Antes: apagar interruptores y volver a
-- publicar el servidor anterior; guardar los datos que esta vuelta atrás borra (ver guion de la Fase 9).
-- ============================================================================
-- 326_clientes_parecidos_rollback.sql — Vuelta atrás exacta de la 326 (OP-2026-113 Fase 5).
-- Antes, poner CLIENTES_ANTIDUPLICADO_MODO = "apagado" (el servidor deja de buscar parecidos).
-- Quita la función, la columna de marca, la tabla de relleno y las claves. Los clientes no se pierden.
-- ============================================================================
BEGIN;
DROP FUNCTION IF EXISTS public.buscar_clientes_parecidos(UUID, TEXT, TEXT, TEXT, UUID, INTEGER);
SELECT set_config('app.skip_audit_triggers', '1', true);
ALTER TABLE public.clientes DROP COLUMN IF EXISTS posible_duplicado_de;
DROP TABLE IF EXISTS public.clientes_valores_relleno;
DROP FUNCTION IF EXISTS public.op113_clave_nombre(TEXT);
DROP FUNCTION IF EXISTS public.op113_clave_telefono(TEXT);
DROP FUNCTION IF EXISTS public.op113_doc_letra(TEXT);
DROP FUNCTION IF EXISTS public.op113_doc_numero(TEXT);
COMMIT;
