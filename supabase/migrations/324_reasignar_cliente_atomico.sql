-- ============================================================================
-- 324_reasignar_cliente_atomico.sql   (PRODUCCIÓN — copia de la de staging 334_staging_reasignar_cliente_atomico.sql, probada en las Fases 1–8)
-- Día de producción (OP-2026-113 Fase 9): NO aplicar sin el "sí" escrito del dueño. Orden 323 → 324 → 325 → 326 → 327,
-- después del respaldo. Guion: docs/operaciones/OP-2026-113_fase9-runbook-produccion.md
-- Verificado en producción (solo lectura, 2026-11-29): existen todas las tablas/columnas/disparadores que usa
-- (trg_clientes_updated, trg_auditoria_camara, registrar_cambio_auditoria, auditoria_catalogo) y ningún nombre nuevo está ocupado.
-- OP-2026-113 — Fase 3: reasignación de clientes en UNA sola transacción, llevando las comisiones correctas.
--
-- Funciones (solo para el servidor, papel service_role):
--   op113_comisiones_movibles(cuenta, cliente, vendedor_origen)  → qué comisiones se pueden pasar y cuáles no
--   preview_reasignacion_cliente(cuenta, cliente)                → resumen para la pantalla (N comisiones, $X)
--   reasignar_cliente_atomico(cuenta, cliente, nuevo, motivo, mover_comisiones, operador)
--   reasignar_clientes_bulk_atomico(cuenta, origen, destino, motivo, mover_comisiones, operador)
--
-- Reglas de dinero (guardarraíl G8):
--   Solo se mueve una comisión si: es del DUEÑO ANTERIOR, está en generada/pendiente/cta_cobrar,
--   no tiene nada pagado (montopagado = 0 y pagadaen vacío), NO es la fila del vendedor de guardia del
--   sábado (calculo_evidencia.split_designado_id = vendedorid) y el nuevo dueño no tiene ya una comisión en
--   ese mismo despacho (la base no admite dos del mismo vendedor por despacho). Las que no cumplen se quedan
--   donde están y se informan.
--   Todo (cliente, comisiones, liberaciones, historial) ocurre o no ocurre: si algo falla, nada cambia.
--   La suma total de comisiones no cambia: solo cambia de manos.
-- Vuelta atrás: 324_reasignar_cliente_atomico_rollback.sql
-- ============================================================================

BEGIN;

-- ── 1. Qué comisiones del cliente se pueden pasar al nuevo dueño ─────────────
CREATE OR REPLACE FUNCTION public.op113_comisiones_movibles(
  p_cuenta_id UUID, p_cliente_id UUID, p_vendedor_origen UUID, p_vendedor_destino UUID DEFAULT NULL
)
RETURNS TABLE (
  comision_id UUID, despacho_id UUID, despacho_numero INTEGER, estado TEXT, monto NUMERIC,
  movible BOOLEAN, motivo_no_movible TEXT
)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT k.id, k.despachoid, d.numero, k.estado, COALESCE(k.totalcomision, 0),
         (k.estado IN ('generada', 'pendiente', 'cta_cobrar')
          AND COALESCE(k.montopagado, 0) = 0 AND k.pagadaen IS NULL
          AND COALESCE(k.calculo_evidencia->>'split_designado_id', '') <> k.vendedorid::text
          AND NOT EXISTS (SELECT 1 FROM public.comisiones k2
                           WHERE k2.despachoid = k.despachoid AND k2.vendedorid = p_vendedor_destino)) AS movible,
         CASE
           WHEN k.estado NOT IN ('generada', 'pendiente', 'cta_cobrar') THEN 'estado ' || k.estado
           WHEN COALESCE(k.montopagado, 0) <> 0 OR k.pagadaen IS NOT NULL THEN 'tiene pago registrado'
           WHEN COALESCE(k.calculo_evidencia->>'split_designado_id', '') = k.vendedorid::text THEN 'vendedor de guardia'
           WHEN EXISTS (SELECT 1 FROM public.comisiones k2
                         WHERE k2.despachoid = k.despachoid AND k2.vendedorid = p_vendedor_destino)
             THEN 'el nuevo dueño ya tiene comisión en ese despacho'
         END AS motivo_no_movible
    FROM public.comisiones k
    JOIN public.notas_despacho d ON d.id = k.despachoid
   WHERE d.cliente_id = p_cliente_id
     AND d.cuenta_id  = p_cuenta_id
     AND k.cuentaid   = p_cuenta_id
     AND k.vendedorid = p_vendedor_origen
   ORDER BY d.numero;
$$;

-- ── 2. Resumen para la pantalla antes de confirmar ───────────────────────────
CREATE OR REPLACE FUNCTION public.preview_reasignacion_cliente(p_cuenta_id UUID, p_cliente_id UUID, p_nuevo_vendedor UUID DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql STABLE
SET search_path = public
AS $$
DECLARE v_cli RECORD; v_res JSONB;
BEGIN
  SELECT id, nombre, vendedor_id INTO v_cli FROM public.clientes WHERE id = p_cliente_id AND cuenta_id = p_cuenta_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'OP113_CLIENTE_NO_ENCONTRADO'; END IF;
  SELECT jsonb_build_object(
           'cliente_id', v_cli.id, 'vendedor_actual', v_cli.vendedor_id,
           'movibles', COALESCE(count(*) FILTER (WHERE m.movible), 0),
           'monto_movible', COALESCE(round(sum(m.monto) FILTER (WHERE m.movible), 2), 0),
           'no_movibles', COALESCE(count(*) FILTER (WHERE NOT m.movible), 0),
           'detalle', COALESCE(jsonb_agg(jsonb_build_object(
               'comision_id', m.comision_id, 'despacho_numero', m.despacho_numero, 'estado', m.estado,
               'monto', m.monto, 'movible', m.movible, 'motivo_no_movible', m.motivo_no_movible)), '[]'::jsonb))
    INTO v_res
    FROM public.op113_comisiones_movibles(p_cuenta_id, p_cliente_id, v_cli.vendedor_id, p_nuevo_vendedor) m;
  RETURN v_res;
END $$;

-- ── 3. Núcleo: reasigna UN cliente (sin validaciones de entrada; lo llaman las funciones públicas) ──
CREATE OR REPLACE FUNCTION public.op113_reasignar_uno(
  p_cuenta_id UUID, p_cliente_id UUID, p_nuevo_vendedor UUID, p_motivo TEXT,
  p_mover_comisiones BOOLEAN, p_operador_id UUID, p_incluir_inactivo BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_cli       RECORD;
  v_operador  UUID;
  v_movidas   JSONB := '[]'::jsonb;
  v_quietas   JSONB := '[]'::jsonb;
  v_ids       UUID[] := ARRAY[]::UUID[];
  v_total     NUMERIC := 0;
  v_lib       INTEGER := 0;
BEGIN
  SELECT id, nombre, vendedor_id INTO v_cli
    FROM public.clientes
   WHERE id = p_cliente_id AND cuenta_id = p_cuenta_id AND (activo OR p_incluir_inactivo)
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'OP113_CLIENTE_NO_ENCONTRADO'; END IF;
  IF v_cli.vendedor_id IS NOT DISTINCT FROM p_nuevo_vendedor THEN RAISE EXCEPTION 'OP113_MISMO_VENDEDOR'; END IF;

  -- El historial exige un usuario real; el "desarrollador virtual" queda como NULL.
  SELECT id INTO v_operador FROM public.usuarios WHERE id = p_operador_id;

  UPDATE public.clientes
     SET vendedor_id = p_nuevo_vendedor,
         ultima_reasig_por = v_operador,
         ultima_reasig_motivo = p_motivo,
         ultima_reasig_en = now(),
         actualizado_en = now()
   WHERE id = p_cliente_id;

  IF p_mover_comisiones AND v_cli.vendedor_id IS NOT NULL THEN
    SELECT COALESCE(array_agg(m.comision_id) FILTER (WHERE m.movible), ARRAY[]::UUID[]),
           COALESCE(sum(m.monto) FILTER (WHERE m.movible), 0),
           COALESCE(jsonb_agg(jsonb_build_object('comision_id', m.comision_id, 'despacho_numero', m.despacho_numero,
                      'estado', m.estado, 'monto', m.monto)) FILTER (WHERE m.movible), '[]'::jsonb),
           COALESCE(jsonb_agg(jsonb_build_object('comision_id', m.comision_id, 'despacho_numero', m.despacho_numero,
                      'monto', m.monto, 'motivo', m.motivo_no_movible)) FILTER (WHERE NOT m.movible), '[]'::jsonb)
      INTO v_ids, v_total, v_movidas, v_quietas
      FROM public.op113_comisiones_movibles(p_cuenta_id, p_cliente_id, v_cli.vendedor_id, p_nuevo_vendedor) m;

    IF array_length(v_ids, 1) > 0 THEN
      UPDATE public.comisiones
         SET vendedorid = p_nuevo_vendedor, actualizadoen = now()
       WHERE id = ANY(v_ids)
         AND vendedorid = v_cli.vendedor_id          -- doble seguro: solo filas del dueño anterior
         AND COALESCE(montopagado, 0) = 0 AND pagadaen IS NULL;
      IF NOT FOUND OR (SELECT count(*) FROM public.comisiones WHERE id = ANY(v_ids) AND vendedorid = p_nuevo_vendedor) <> array_length(v_ids, 1) THEN
        RAISE EXCEPTION 'OP113_COMISIONES_CAMBIARON: las comisiones cambiaron durante la reasignación; reintentar';
      END IF;

      UPDATE public.comision_liberaciones
         SET vendedor_id = p_nuevo_vendedor
       WHERE comision_id = ANY(v_ids);
      GET DIAGNOSTICS v_lib = ROW_COUNT;
    END IF;
  END IF;

  INSERT INTO public.reasignaciones_clientes (cliente_id, vendedor_origen, vendedor_destino, supervisor_id, motivo, cuenta_id)
  VALUES (p_cliente_id, v_cli.vendedor_id, p_nuevo_vendedor, v_operador, p_motivo, p_cuenta_id);

  RETURN jsonb_build_object(
    'cliente_id', v_cli.id, 'nombre', v_cli.nombre,
    'vendedor_origen', v_cli.vendedor_id, 'vendedor_destino', p_nuevo_vendedor,
    'mover_comisiones', p_mover_comisiones,
    'comisiones_movidas', v_movidas, 'monto_movido', round(v_total, 2),
    'comisiones_no_movidas', v_quietas, 'liberaciones_movidas', v_lib);
END $$;

-- ── Validaciones comunes ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.op113_validar_reasignacion(p_cuenta_id UUID, p_destino UUID, p_motivo TEXT)
RETURNS VOID
LANGUAGE plpgsql STABLE
SET search_path = public
AS $$
BEGIN
  IF length(regexp_replace(COALESCE(p_motivo, ''), '\s', '', 'g')) < 10 THEN
    RAISE EXCEPTION 'OP113_MOTIVO_CORTO: el motivo debe tener al menos 10 letras';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.usuarios WHERE id = p_destino AND activo AND cuenta_id = p_cuenta_id) THEN
    RAISE EXCEPTION 'OP113_DESTINO_INVALIDO: el vendedor destino no existe, está inactivo o es de otra empresa';
  END IF;
END $$;

-- ── 4. Reasignar un cliente ──────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.reasignar_cliente_atomico(
  p_cuenta_id UUID, p_cliente_id UUID, p_nuevo_vendedor UUID, p_motivo TEXT,
  p_mover_comisiones BOOLEAN DEFAULT true, p_operador_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  PERFORM public.op113_validar_reasignacion(p_cuenta_id, p_nuevo_vendedor, p_motivo);
  RETURN public.op113_reasignar_uno(p_cuenta_id, p_cliente_id, p_nuevo_vendedor, trim(p_motivo),
                                    COALESCE(p_mover_comisiones, true), p_operador_id);
END $$;

-- ── 5. Reasignar todos los clientes de un vendedor ───────────────────────────
CREATE OR REPLACE FUNCTION public.reasignar_clientes_bulk_atomico(
  p_cuenta_id UUID, p_vendedor_origen UUID, p_vendedor_destino UUID, p_motivo TEXT,
  p_mover_comisiones BOOLEAN DEFAULT true, p_operador_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  r RECORD; v_uno JSONB; v_n INTEGER := 0; v_com INTEGER := 0; v_quietas INTEGER := 0; v_monto NUMERIC := 0;
  v_detalle JSONB := '[]'::jsonb;
BEGIN
  IF p_vendedor_origen IS NOT DISTINCT FROM p_vendedor_destino THEN RAISE EXCEPTION 'OP113_MISMO_VENDEDOR'; END IF;
  PERFORM public.op113_validar_reasignacion(p_cuenta_id, p_vendedor_destino, p_motivo);
  FOR r IN SELECT id FROM public.clientes
            WHERE vendedor_id = p_vendedor_origen AND cuenta_id = p_cuenta_id   -- activos e inactivos, como antes
            ORDER BY id FOR UPDATE
  LOOP
    v_uno := public.op113_reasignar_uno(p_cuenta_id, r.id, p_vendedor_destino, trim(p_motivo),
                                        COALESCE(p_mover_comisiones, true), p_operador_id, true);
    v_n := v_n + 1;
    v_com := v_com + jsonb_array_length(v_uno->'comisiones_movidas');
    v_quietas := v_quietas + jsonb_array_length(v_uno->'comisiones_no_movidas');
    v_monto := v_monto + (v_uno->>'monto_movido')::numeric;
    IF jsonb_array_length(v_uno->'comisiones_movidas') > 0 OR jsonb_array_length(v_uno->'comisiones_no_movidas') > 0 THEN
      v_detalle := v_detalle || jsonb_build_array(v_uno);
    END IF;
  END LOOP;
  RETURN jsonb_build_object('reasignados', v_n, 'comisiones_movidas', v_com, 'comisiones_no_movidas', v_quietas,
                            'monto_movido', round(v_monto, 2), 'detalle', v_detalle);
END $$;

-- ── Permisos: solo el servidor. (Lección N50: las funciones internas también necesitan permiso
--    para service_role, porque se ejecutan con los permisos de quien llama.)
DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.op113_comisiones_movibles(uuid, uuid, uuid, uuid)',
    'public.preview_reasignacion_cliente(uuid, uuid, uuid)',
    'public.op113_reasignar_uno(uuid, uuid, uuid, text, boolean, uuid, boolean)',
    'public.op113_validar_reasignacion(uuid, uuid, text)',
    'public.reasignar_cliente_atomico(uuid, uuid, uuid, text, boolean, uuid)',
    'public.reasignar_clientes_bulk_atomico(uuid, uuid, uuid, text, boolean, uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;

COMMIT;
