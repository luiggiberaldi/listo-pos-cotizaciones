-- ============================================================================
-- 332_op139_permisos_usuario_y_precio_personalizado_rollback.sql
-- Vuelta atrás de OP-2026-139.
-- ============================================================================

BEGIN;

ALTER TABLE public.notas_despacho_items
  DROP COLUMN IF EXISTS precio_lista_usd,
  DROP COLUMN IF EXISTS precio_personalizado;

ALTER TABLE public.cotizacion_items
  DROP COLUMN IF EXISTS precio_lista_usd,
  DROP COLUMN IF EXISTS precio_personalizado;

ALTER TABLE public.usuarios
  DROP COLUMN IF EXISTS permisos;

COMMIT;
