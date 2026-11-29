-- ============================================================================
-- 334_staging_reasignar_cliente_atomico_rollback.sql — Vuelta atrás exacta de la 334 (OP-2026-113 Fase 3).
-- Solo quita funciones nuevas; no toca datos. Antes de aplicarla, apagar el interruptor
-- REASIGNAR_MUEVE_COMISIONES (el servidor vuelve a la reasignación anterior).
-- ============================================================================
BEGIN;
DROP FUNCTION IF EXISTS public.reasignar_clientes_bulk_atomico(uuid, uuid, uuid, text, boolean, uuid);
DROP FUNCTION IF EXISTS public.reasignar_cliente_atomico(uuid, uuid, uuid, text, boolean, uuid);
DROP FUNCTION IF EXISTS public.op113_validar_reasignacion(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.op113_reasignar_uno(uuid, uuid, uuid, text, boolean, uuid, boolean);
DROP FUNCTION IF EXISTS public.preview_reasignacion_cliente(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.op113_comisiones_movibles(uuid, uuid, uuid, uuid);
COMMIT;
