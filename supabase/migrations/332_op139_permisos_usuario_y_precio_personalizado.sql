-- ============================================================================
-- 332_op139_permisos_usuario_y_precio_personalizado.sql
-- OP-2026-139: Llavero de permisos flexible en usuarios (permisos JSONB),
-- encendido inicial en EMPRESA (editar_precios_cotizacion = true) y trazabilidad
-- de precios personalizados en cotizacion_items y notas_despacho_items.
-- Vuelta atrás: 332_op139_permisos_usuario_y_precio_personalizado_rollback.sql
-- ============================================================================

BEGIN;

-- ── 1. Llavero de permisos en usuarios ──────────────────────────────────────
ALTER TABLE public.usuarios
  ADD COLUMN IF NOT EXISTS permisos JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.usuarios.permisos IS
  'OP-2026-139: llavero flexible de permisos por usuario (ej. {"editar_precios_cotizacion": true}).';

-- public.usuarios usa permisos de lectura por columna para no exponer pin_hash/pin_salt:
GRANT SELECT (permisos) ON public.usuarios TO authenticated;

-- Encender editar_precios_cotizacion en el usuario EMPRESA existente (sin ensuciar auditoría).
SELECT set_config('app.skip_audit_triggers', '1', true);
UPDATE public.usuarios
   SET permisos = COALESCE(permisos, '{}'::jsonb) || '{"editar_precios_cotizacion": true}'::jsonb
 WHERE upper(trim(nombre)) = 'EMPRESA'
   AND NOT COALESCE((permisos->>'editar_precios_cotizacion')::boolean, false);
SELECT set_config('app.skip_audit_triggers', '0', true);

-- ── 2. Trazabilidad de precios personalizados en cotizaciones y despachos ───
ALTER TABLE public.cotizacion_items
  ADD COLUMN IF NOT EXISTS precio_personalizado BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS precio_lista_usd NUMERIC(12,4);

COMMENT ON COLUMN public.cotizacion_items.precio_personalizado IS
  'OP-2026-139: true si el usuario autorizado escribió un precio personalizado distinto a P1/P2/P3.';
COMMENT ON COLUMN public.cotizacion_items.precio_lista_usd IS
  'OP-2026-139: precio de lista de referencia al momento de personalizar el precio.';

ALTER TABLE public.notas_despacho_items
  ADD COLUMN IF NOT EXISTS precio_personalizado BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS precio_lista_usd NUMERIC(12,4);

COMMENT ON COLUMN public.notas_despacho_items.precio_personalizado IS
  'OP-2026-139: true si esta línea proviene de un precio personalizado (visible para Administración/Jefe).';
COMMENT ON COLUMN public.notas_despacho_items.precio_lista_usd IS
  'OP-2026-139: precio de lista de referencia al momento de personalizar el precio.';

COMMIT;
