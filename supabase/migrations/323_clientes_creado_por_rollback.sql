-- PRODUCCIÓN — copia de 333_staging_clientes_creado_por_rollback.sql (ensayada en staging, Fase 8). Antes: apagar interruptores y volver a
-- publicar el servidor anterior; guardar los datos que esta vuelta atrás borra (ver guion de la Fase 9).
-- ============================================================================
-- 323_clientes_creado_por_rollback.sql — Vuelta atrás exacta de la 323 (OP-2026-113 Fase 1).
-- Quita disparadores, funciones, columnas y la entrada CREAR_CLIENTE del catálogo
-- (solo si no hay registros de auditoría que la usen). Los clientes no se pierden.
-- ============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_clientes_propiedad_insert ON public.clientes;
DROP TRIGGER IF EXISTS trg_clientes_propiedad_inmutable ON public.clientes;
DROP FUNCTION IF EXISTS public.trg_clientes_propiedad_insert();
DROP FUNCTION IF EXISTS public.trg_clientes_propiedad_inmutable();
DROP FUNCTION IF EXISTS public.op113_es_restauracion();

-- Quitar columnas sin disparar la cámara de auditoría por cada fila.
SELECT set_config('app.skip_audit_triggers', '1', true);
ALTER TABLE public.clientes
  DROP COLUMN IF EXISTS creado_por,
  DROP COLUMN IF EXISTS creado_por_nombre,
  DROP COLUMN IF EXISTS dueno_original_id,
  DROP COLUMN IF EXISTS dueno_original_fuente;

DELETE FROM public.auditoria_catalogo c
 WHERE c.accion = 'CREAR_CLIENTE'
   AND NOT EXISTS (SELECT 1 FROM public.auditoria a WHERE a.accion = 'CREAR_CLIENTE');

COMMIT;
