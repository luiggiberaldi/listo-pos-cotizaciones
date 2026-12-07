-- ============================================================================
-- 331_op137_cuarentena_duplicados_prefijo_rollback.sql
-- Vuelta atrás de OP-2026-137 (cuarentena por mismo número y distinto prefijo).
-- ============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.buscar_mismo_numero_distinto_prefijo(UUID, TEXT, UUID, INTEGER);
DROP INDEX IF EXISTS public.idx_clientes_pendiente_revision_dup;

ALTER TABLE public.clientes
  DROP COLUMN IF EXISTS revision_duplicado_motivo,
  DROP COLUMN IF EXISTS pendiente_revision_duplicado;

-- Las acciones del catálogo solo se borran si no tienen registros en auditoria_registros.
DELETE FROM public.auditoria_catalogo
 WHERE accion IN ('APROBAR_CLIENTE_CUARENTENA', 'DESCARTAR_CLIENTE_CUARENTENA')
   AND NOT EXISTS (
     SELECT 1 FROM public.auditoria_registros r WHERE r.accion = auditoria_catalogo.accion
   );

COMMIT;
