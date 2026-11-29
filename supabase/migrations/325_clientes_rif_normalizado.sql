-- ============================================================================
-- 325_clientes_rif_normalizado.sql   (PRODUCCIÓN — copia de la de staging 335_staging_clientes_rif_normalizado.sql, probada en las Fases 1–8)
-- Día de producción (OP-2026-113 Fase 9): NO aplicar sin el "sí" escrito del dueño. Orden 323 → 324 → 325 → 326 → 327,
-- después del respaldo. Guion: docs/operaciones/OP-2026-113_fase9-runbook-produccion.md
-- Verificado en producción (solo lectura, 2026-11-29): existen todas las tablas/columnas/disparadores que usa
-- (trg_clientes_updated, trg_auditoria_camara, registrar_cambio_auditoria, auditoria_catalogo) y ningún nombre nuevo está ocupado.
-- OP-2026-113 — Fase 4: RIF/cédula normalizado y bloqueo de duplicados en la base.
--
-- Qué hace:
--   1. Función op113_normalizar_rif(texto): mayúsculas, solo letras y números ("J-12.345.678-9" → "J123456789").
--   2. Comprobación previa (G5): si ya hay dos clientes de la misma empresa con el mismo RIF normalizado
--      (activos o inactivos), se DETIENE y no cambia nada. Nunca arregla datos por su cuenta.
--   3. Columna clientes.rif_normalizado, que la base llena sola al crear o cambiar el RIF.
--      (No es una columna "calculada" de PostgreSQL a propósito: esas rechazan valores al restaurar
--      respaldos; esta acepta la restauración y recalcula el valor.)
--   4. Índice único (empresa, rif_normalizado): la base rechaza un segundo cliente con el mismo RIF
--      aunque esté escrito distinto. Clientes sin RIF no cuentan.
-- Vuelta atrás: 325_clientes_rif_normalizado_rollback.sql
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.op113_normalizar_rif(p TEXT)
RETURNS TEXT
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT NULLIF(upper(regexp_replace(COALESCE(p, ''), '[^A-Za-z0-9]', '', 'g')), '') $$;
GRANT EXECUTE ON FUNCTION public.op113_normalizar_rif(TEXT) TO PUBLIC;  -- la usa el disparador con el papel de quien escribe (lección N50)

DO $$
DECLARE v_dups TEXT;
BEGIN
  SELECT string_agg(format('%s (%s clientes)', r, n), ', ')
    INTO v_dups
    FROM (SELECT public.op113_normalizar_rif(rif_cedula) r, count(*) n
            FROM public.clientes
           WHERE public.op113_normalizar_rif(rif_cedula) IS NOT NULL
           GROUP BY cuenta_id, 1 HAVING count(*) > 1) x;
  IF v_dups IS NOT NULL THEN
    RAISE EXCEPTION 'OP113_PRECHECK_RIF_REPETIDOS: hay RIF repetidos tras normalizar: %. Resolverlos antes de aplicar.', v_dups;
  END IF;
END $$;

ALTER TABLE public.clientes ADD COLUMN rif_normalizado TEXT;
COMMENT ON COLUMN public.clientes.rif_normalizado IS 'OP-2026-113: RIF/cédula en mayúsculas, solo letras y números. Lo llena la base; base del bloqueo de duplicados.';

CREATE OR REPLACE FUNCTION public.trg_clientes_rif_normalizado()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.rif_normalizado := public.op113_normalizar_rif(NEW.rif_cedula);
  RETURN NEW;
END $$;
GRANT EXECUTE ON FUNCTION public.trg_clientes_rif_normalizado() TO PUBLIC;

-- Relleno sin cámara de auditoría ni cambio de actualizado_en (igual que la 323).
SELECT set_config('app.skip_audit_triggers', '1', true);
ALTER TABLE public.clientes DISABLE TRIGGER trg_clientes_updated;
UPDATE public.clientes SET rif_normalizado = public.op113_normalizar_rif(rif_cedula)
 WHERE rif_normalizado IS DISTINCT FROM public.op113_normalizar_rif(rif_cedula);
ALTER TABLE public.clientes ENABLE TRIGGER trg_clientes_updated;
SELECT set_config('app.skip_audit_triggers', '0', true);

CREATE TRIGGER trg_clientes_rif_normalizado
  BEFORE INSERT OR UPDATE ON public.clientes
  FOR EACH ROW EXECUTE FUNCTION public.trg_clientes_rif_normalizado();

CREATE UNIQUE INDEX clientes_cuenta_rif_normalizado_uniq
  ON public.clientes (cuenta_id, rif_normalizado)
  WHERE rif_normalizado IS NOT NULL;

COMMIT;
