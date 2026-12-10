-- ============================================================================
-- 333_op141_cotizar_sin_cliente_rollback.sql
-- Vuelta atrás segura de OP-2026-141.
-- Nota: no re-aplica NOT NULL a cliente_id si ya existen cotizaciones con
-- cliente_id IS NULL, para no perder datos existentes.
-- ============================================================================

BEGIN;

SELECT set_config('app.skip_audit_triggers', '1', true);
UPDATE public.usuarios
   SET permisos = COALESCE(permisos, '{}'::jsonb) - 'cotizar_sin_cliente'
 WHERE permisos ? 'cotizar_sin_cliente';
SELECT set_config('app.skip_audit_triggers', '0', true);

ALTER TABLE public.cotizaciones
  DROP COLUMN IF EXISTS cliente_nombre_libre;

CREATE OR REPLACE FUNCTION public.validar_cliente_para_cotizar()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_cliente RECORD;
BEGIN
  IF current_setting('app.restaurando_respaldo', true) = 'on' THEN
    RETURN NEW;
  END IF;

  SELECT nombre, telefono, email
  INTO v_cliente
  FROM public.clientes WHERE id = NEW.cliente_id AND activo = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLIENTE_INVALIDO: El cliente no existe o está inactivo';
  END IF;

  IF v_cliente.nombre IS NULL OR trim(v_cliente.nombre) = '' THEN
    RAISE EXCEPTION 'CLIENTE_SIN_NOMBRE: El cliente debe tener nombre para cotizar';
  END IF;

  IF (v_cliente.telefono IS NULL OR trim(v_cliente.telefono) = '')
     AND (v_cliente.email IS NULL OR trim(v_cliente.email) = '') THEN
    RAISE EXCEPTION 'CLIENTE_SIN_CONTACTO: El cliente debe tener teléfono o email para cotizar';
  END IF;

  RETURN NEW;
END;
$function$;

COMMIT;
