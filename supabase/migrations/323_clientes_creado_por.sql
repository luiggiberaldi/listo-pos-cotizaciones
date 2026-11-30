-- ============================================================================
-- 323_clientes_creado_por.sql   (PRODUCCIÓN — copia de la de staging 333_staging_clientes_creado_por.sql, probada en las Fases 1–8)
-- Día de producción (OP-2026-113 Fase 9): NO aplicar sin el "sí" escrito del dueño. Orden 323 → 324 → 325 → 326 → 327,
-- después del respaldo. Guion: docs/operaciones/OP-2026-113_fase9-runbook-produccion.md
-- Verificado en producción (solo lectura, 2026-11-29): existen todas las tablas/columnas/disparadores que usa
-- (trg_clientes_updated, trg_auditoria_camara, registrar_cambio_auditoria, auditoria_catalogo) y ningún nombre nuevo está ocupado.
-- OP-2026-113 — Fase 1: prueba de quién creó el cliente y quién fue su primer dueño.
--
-- Qué hace:
--   1. Comprobación previa (G5): se detiene si las columnas ya existen con otro uso.
--   2. Agrega columnas: creado_por, creado_por_nombre, dueno_original_id, dueno_original_fuente.
--   3. Rellena SOLO dueno_original_* para los clientes existentes ('inferido'):
--        primer vendedor_origen del historial de reasignaciones, o el dueño actual.
--      creado_por de los clientes viejos queda VACÍO (no se inventa).
--      El relleno no dispara la cámara de auditoría ni cambia actualizado_en.
--   4. Al crear un cliente, la base llena sola dueno_original_* y, si el servidor no lo mandó,
--      creado_por desde la identidad del operador (cabeceras x-operator-*).
--   5. Impide modificar esas 4 columnas después de creado el cliente
--      (excepto en restauraciones de respaldo: x-audit-skip=1 o app.skip_audit_triggers=1).
-- Vuelta atrás: 323_clientes_creado_por_rollback.sql
-- ============================================================================

BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'clientes'
                AND column_name IN ('creado_por', 'creado_por_nombre', 'dueno_original_id', 'dueno_original_fuente')) THEN
    RAISE EXCEPTION 'OP113_PRECHECK: clientes ya tiene columnas de propiedad; revisar antes de aplicar';
  END IF;
END $$;

ALTER TABLE public.clientes
  ADD COLUMN creado_por            UUID,
  ADD COLUMN creado_por_nombre     TEXT,
  ADD COLUMN dueno_original_id     UUID,
  ADD COLUMN dueno_original_fuente TEXT
    CHECK (dueno_original_fuente IN ('registro', 'inferido', 'desconocido'));

COMMENT ON COLUMN public.clientes.creado_por IS 'OP-2026-113: operador que creó el cliente. NULL = desconocido (clientes anteriores a la regla). No editable.';
COMMENT ON COLUMN public.clientes.dueno_original_id IS 'OP-2026-113: primer vendedor dueño del cliente. No editable.';
COMMENT ON COLUMN public.clientes.dueno_original_fuente IS 'OP-2026-113: registro = guardado al crear; inferido = deducido del historial; desconocido = sin datos.';

-- Relleno de clientes existentes sin cámara de auditoría ni cambio de actualizado_en.
SELECT set_config('app.skip_audit_triggers', '1', true);
ALTER TABLE public.clientes DISABLE TRIGGER trg_clientes_updated;

UPDATE public.clientes c
   SET dueno_original_id = COALESCE(h.vendedor_origen, c.vendedor_id),
       dueno_original_fuente = CASE WHEN COALESCE(h.vendedor_origen, c.vendedor_id) IS NULL
                                    THEN 'desconocido' ELSE 'inferido' END
  FROM public.clientes c2
  LEFT JOIN LATERAL (
    SELECT r.vendedor_origen
      FROM public.reasignaciones_clientes r
     WHERE r.cliente_id = c2.id AND r.vendedor_origen IS NOT NULL
     ORDER BY r.creado_en ASC
     LIMIT 1
  ) h ON true
 WHERE c2.id = c.id;

ALTER TABLE public.clientes ENABLE TRIGGER trg_clientes_updated;
SELECT set_config('app.skip_audit_triggers', '0', true);

-- ¿La petición actual es una restauración de respaldo?
CREATE OR REPLACE FUNCTION public.op113_es_restauracion()
RETURNS BOOLEAN
LANGUAGE plpgsql STABLE
SET search_path = public
AS $$
DECLARE v_h JSONB := '{}'::jsonb;
BEGIN
  IF current_setting('app.skip_audit_triggers', true) = '1' THEN RETURN true; END IF;
  BEGIN
    v_h := NULLIF(current_setting('request.headers', true), '')::jsonb;
  EXCEPTION WHEN OTHERS THEN v_h := '{}'::jsonb;
  END;
  RETURN COALESCE(v_h->>'x-audit-skip', '') = '1';
END $$;

-- Al crear: llena dueño original y, si falta, quién lo creó.
CREATE OR REPLACE FUNCTION public.trg_clientes_propiedad_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_h      JSONB := '{}'::jsonb;
  v_rol    TEXT;
  v_op_txt TEXT;
BEGIN
  IF public.op113_es_restauracion() THEN
    -- Restauración: se respetan los valores del respaldo; si el respaldo es anterior a esta regla, se infiere.
    IF NEW.dueno_original_id IS NULL THEN
      NEW.dueno_original_id := NEW.vendedor_id;
      NEW.dueno_original_fuente := CASE WHEN NEW.vendedor_id IS NULL THEN 'desconocido' ELSE 'inferido' END;
    END IF;
    RETURN NEW;
  END IF;

  NEW.dueno_original_id := NEW.vendedor_id;
  NEW.dueno_original_fuente := CASE WHEN NEW.vendedor_id IS NULL THEN 'desconocido' ELSE 'registro' END;

  BEGIN
    v_rol := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '');
  EXCEPTION WHEN OTHERS THEN v_rol := '';
  END;

  IF v_rol = 'service_role' OR current_user IN ('service_role', 'postgres') THEN
    -- Solo el servidor (o mantenimiento) puede declarar quién creó el cliente.
    IF NEW.creado_por IS NULL THEN
      BEGIN
        v_h := NULLIF(current_setting('request.headers', true), '')::jsonb;
      EXCEPTION WHEN OTHERS THEN v_h := '{}'::jsonb;
      END;
      v_op_txt := NULLIF(TRIM(COALESCE(v_h->>'x-operator-id', '')), '');
      IF v_op_txt ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        NEW.creado_por := v_op_txt::uuid;
        NEW.creado_por_nombre := COALESCE(NEW.creado_por_nombre, NULLIF(TRIM(COALESCE(v_h->>'x-operator-nombre', '')), ''));
      END IF;
    END IF;
  ELSE
    -- Desde el navegador no se acepta un "creado por" declarado: queda desconocido.
    NEW.creado_por := NULL;
    NEW.creado_por_nombre := NULL;
  END IF;

  RETURN NEW;
END $$;

-- Después de creado: nadie cambia estas columnas.
CREATE OR REPLACE FUNCTION public.trg_clientes_propiedad_inmutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF (NEW.creado_por            IS DISTINCT FROM OLD.creado_por
   OR NEW.creado_por_nombre     IS DISTINCT FROM OLD.creado_por_nombre
   OR NEW.dueno_original_id     IS DISTINCT FROM OLD.dueno_original_id
   OR NEW.dueno_original_fuente IS DISTINCT FROM OLD.dueno_original_fuente)
   AND NOT public.op113_es_restauracion() THEN
    RAISE EXCEPTION 'OP113_PROPIEDAD_INMUTABLE: creado_por y dueno_original no se pueden modificar'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_clientes_propiedad_insert
  BEFORE INSERT ON public.clientes
  FOR EACH ROW EXECUTE FUNCTION public.trg_clientes_propiedad_insert();

CREATE TRIGGER trg_clientes_propiedad_inmutable
  BEFORE UPDATE ON public.clientes
  FOR EACH ROW EXECUTE FUNCTION public.trg_clientes_propiedad_inmutable();

-- OJO (hallado en la prueba en vivo 2026-11-28): esta función la llaman los disparadores con los permisos
-- de quien inserta (servidor = service_role; probador nocturno = authenticated). Si se le quita el permiso
-- de ejecución, crear clientes falla con "permission denied for function op113_es_restauracion".
-- Solo lee ajustes de la petición, no expone datos: queda abierta.
GRANT EXECUTE ON FUNCTION public.op113_es_restauracion() TO PUBLIC;

-- Catálogo de acciones de auditoría (regla OP-2026-110)
INSERT INTO public.auditoria_catalogo (accion, categoria, titulo_es, importancia, oculta_supervisor) VALUES
  ('CREAR_CLIENTE', 'CLIENTE', 'Registró un nuevo cliente', 'normal', false)
ON CONFLICT (accion) DO NOTHING;

-- Comprobación final: todos los clientes tienen fuente de dueño original.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.clientes WHERE dueno_original_fuente IS NULL) THEN
    RAISE EXCEPTION 'OP113_POSTCHECK: quedaron clientes sin dueno_original_fuente';
  END IF;
END $$;

COMMIT;
