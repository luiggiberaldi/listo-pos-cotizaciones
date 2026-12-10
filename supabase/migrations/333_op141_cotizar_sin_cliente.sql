-- ============================================================================
-- 333_op141_cotizar_sin_cliente.sql
-- OP-2026-141: Permitir cotizar sin cliente registrado (Jefe/Desarrollador de
-- fábrica y vendedores autorizados vía usuarios.permisos.cotizar_sin_cliente).
-- Enciende inicialmente cotizar_sin_cliente = true en el usuario EMPRESA.
-- Vuelta atrás: 333_op141_cotizar_sin_cliente_rollback.sql
-- ============================================================================

BEGIN;

-- ── 1. Permitir cotizaciones sin cliente registrado + nombre rápido opcional ─
ALTER TABLE public.cotizaciones
  ALTER COLUMN cliente_id DROP NOT NULL;

ALTER TABLE public.cotizaciones
  ADD COLUMN IF NOT EXISTS cliente_nombre_libre TEXT;

COMMENT ON COLUMN public.cotizaciones.cliente_nombre_libre IS
  'OP-2026-141: nombre o referencia rápida opcional cuando la cotización se emite sin cliente registrado (si es NULL y cliente_id es NULL, la UI y el PDF muestran "Cliente general").';

-- ── 2. Actualizar trigger validar_cliente_para_cotizar para permitir cliente_id NULL
--        solo cuando el vendedor es Jefe/Desarrollador o tiene cotizar_sin_cliente = true ──
CREATE OR REPLACE FUNCTION public.validar_cliente_para_cotizar()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_cliente RECORD;
  v_operador RECORD;
BEGIN
  IF current_setting('app.restaurando_respaldo', true) = 'on' THEN
    RETURN NEW;
  END IF;

  -- OP-2026-141: permitir cotización sin cliente solo para Jefe/Desarrollador
  -- o usuarios con la llave cotizar_sin_cliente encendida en usuarios.permisos.
  IF NEW.cliente_id IS NULL THEN
    SELECT rol, permisos
      INTO v_operador
      FROM public.usuarios
     WHERE id = NEW.vendedor_id;

    IF FOUND AND (
      v_operador.rol IN ('jefe', 'desarrollador')
      OR COALESCE((v_operador.permisos->>'cotizar_sin_cliente')::boolean, false)
    ) THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'PERMISO_COTIZAR_SIN_CLIENTE: No tienes permiso para cotizar sin cliente';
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

-- ── 3. Encender cotizar_sin_cliente en EMPRESA (sin ensuciar auditoría) ─────
SELECT set_config('app.skip_audit_triggers', '1', true);
UPDATE public.usuarios
   SET permisos = COALESCE(permisos, '{}'::jsonb) || '{"cotizar_sin_cliente": true}'::jsonb
 WHERE upper(trim(nombre)) = 'EMPRESA'
   AND NOT COALESCE((permisos->>'cotizar_sin_cliente')::boolean, false);
SELECT set_config('app.skip_audit_triggers', '0', true);

COMMIT;
