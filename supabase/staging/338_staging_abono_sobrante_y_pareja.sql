-- ============================================================================
-- 338_staging_abono_sobrante_y_pareja.sql — STAGING (spupqgkdsgohxxfoxydl)
-- OP-2026-123: Sobrante en abonos (Saldo a Favor / Vuelto) + Anulación en pareja
-- Espejo de producción preparada: supabase/migrations/329_abono_sobrante_y_pareja.sql
-- Reversa exacta: 338_staging_abono_sobrante_y_pareja_rollback.sql
-- ============================================================================

BEGIN;

-- 1) Columna opcional para enlazar un abono y el saldo a favor nacido del mismo pago
ALTER TABLE public.cuentas_por_cobrar
  ADD COLUMN IF NOT EXISTS pago_grupo_id UUID NULL;

CREATE INDEX IF NOT EXISTS ix_cxc_pago_grupo
  ON public.cuentas_por_cobrar (pago_grupo_id)
  WHERE pago_grupo_id IS NOT NULL;

-- 2) Catálogo de Auditoría 2.0 (regla OP-2026-110: sensible en dinero, oculto a supervisor)
INSERT INTO public.auditoria_catalogo (accion, categoria, titulo_es, importancia, oculta_supervisor) VALUES
  ('REGISTRAR_ABONO_CON_SOBRANTE',   'FINANZAS', 'Registró abono con sobrante pasado a saldo a favor', 'sensible', true),
  ('ANULAR_PAGO_DIVIDIDO',           'FINANZAS', 'Anuló en pareja un pago dividido (abono + saldo a favor)', 'sensible', true),
  ('ANULAR_PAGO_DIVIDIDO_RECHAZADO', 'FINANZAS', 'Intento rechazado de anular pago dividido', 'sensible', true)
ON CONFLICT (accion) DO NOTHING;

-- 3) Helper interno: detecta si un texto/JSON de formas de pago contiene algún método NO monetario
CREATE OR REPLACE FUNCTION public.cxc_contiene_metodo_no_monetario(p_fp TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_txt  TEXT := trim(coalesce(p_fp, ''));
  v_json JSONB;
  v_el   JSONB;
  v_met  TEXT;
  v_no_monetarios CONSTANT TEXT[] := ARRAY[
    '', 'cruce', 'cruce interno', 'saldo a favor', 'donación', 'donacion',
    'devolución', 'devolucion', 'ajuste de cuenta', 'cta por cobrar',
    'cuenta por cobrar', 'cobro a destino', 'cod', 'crédito', 'credito',
    'préstamo', 'prestamo'
  ];
BEGIN
  IF v_txt = '' THEN
    RETURN true;
  END IF;
  IF left(v_txt, 1) = '[' THEN
    BEGIN
      v_json := v_txt::jsonb;
    EXCEPTION WHEN OTHERS THEN
      RETURN true;
    END;
    IF jsonb_typeof(v_json) <> 'array' OR jsonb_array_length(v_json) = 0 THEN
      RETURN true;
    END IF;
    FOR v_el IN SELECT * FROM jsonb_array_elements(v_json) LOOP
      v_met := lower(trim(coalesce(v_el->>'metodo', v_el->>'formaPago', '')));
      IF v_met = ANY(v_no_monetarios) THEN
        RETURN true;
      END IF;
    END LOOP;
    RETURN false;
  ELSE
    RETURN lower(v_txt) = ANY(v_no_monetarios);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.cxc_contiene_metodo_no_monetario(text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cxc_contiene_metodo_no_monetario(text) TO service_role;

-- 4) Reemplazo IN-PLACE (misma firma de 13 argumentos, evita error 42725) de cxc_registrar_abono_atomico.
--    Cuando p_meta->>'excedente_a_favor' > 0, guarda en el MISMO turno y transacción:
--      a) abono exacto por la deuda pendiente (v_saldo -> deuda queda en $0.00, 0 "pagos de más"), y
--      b) crédito (saldo a favor) por el sobrante exacto, enlazados por pago_grupo_id.
CREATE OR REPLACE FUNCTION public.cxc_registrar_abono_atomico(
  p_cliente_id          uuid,
  p_monto               numeric,
  p_forma_pago          text,
  p_referencia          text,
  p_descripcion         text,
  p_despacho_id         uuid,
  p_registrado_por      uuid,
  p_usuario_nombre      text,
  p_usuario_rol         text,
  p_idempotency_key     text    default null,
  p_confirmar_duplicado boolean default false,
  p_ip                  text    default null,
  p_meta                jsonb   default '{}'::jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cuenta       uuid;
  v_prev         record;
  v_prev_cred_id uuid;
  v_igual        record;
  v_saldo        numeric;
  v_favor        numeric;
  v_favor_nuevo  numeric;
  v_monto        numeric := round(p_monto, 4);
  v_excedente    numeric := round(coalesce(public.cxc_num(p_meta->>'excedente_a_favor'), 0), 4);
  v_fp_exc       text    := nullif(trim(coalesce(p_meta->>'forma_pago_excedente', '')), '');
  v_desc_exc     text    := nullif(trim(coalesce(p_meta->>'descripcion_excedente', '')), '');
  v_nuevo        numeric;
  v_id           uuid;
  v_cred_id      uuid    := null;
  v_grupo_id     uuid    := null;
BEGIN
  IF p_monto IS NULL OR p_monto <= 0 THEN
    RAISE EXCEPTION 'MONTO_INVALIDO' USING errcode = 'P0001';
  END IF;
  IF v_excedente < 0 THEN
    RAISE EXCEPTION 'MONTO_INVALIDO' USING errcode = 'P0001';
  END IF;

  -- Guardarraíl G3: jamás generar saldo a favor desde Cruce, Ajuste de cuenta o métodos no monetarios
  IF v_excedente > 0.005 THEN
    IF public.cxc_contiene_metodo_no_monetario(p_forma_pago)
       OR public.cxc_contiene_metodo_no_monetario(coalesce(v_fp_exc, p_forma_pago)) THEN
      RAISE EXCEPTION 'EXCEDENTE_NO_MONETARIO' USING errcode = 'P0001';
    END IF;
  END IF;

  -- Turno único por cliente
  SELECT cuenta_id INTO v_cuenta FROM public.clientes WHERE id = p_cliente_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLIENTE_NO_ENCONTRADO' USING errcode = 'P0001';
  END IF;

  -- Guardarraíl G6: huella única (cubre tanto abono simple como pago dividido)
  IF p_idempotency_key IS NOT NULL AND p_idempotency_key <> '' THEN
    SELECT id, cliente_id, saldo_usd, pago_grupo_id INTO v_prev
      FROM public.cuentas_por_cobrar
     WHERE cuenta_id IS NOT DISTINCT FROM v_cuenta AND idempotency_key = p_idempotency_key
     LIMIT 1;
    IF FOUND THEN
      IF v_prev.cliente_id <> p_cliente_id THEN
        RAISE EXCEPTION 'CLAVE_DE_OTRO_CLIENTE' USING errcode = 'P0001';
      END IF;
      IF v_prev.pago_grupo_id IS NOT NULL THEN
        SELECT id INTO v_prev_cred_id
          FROM public.cuentas_por_cobrar
         WHERE pago_grupo_id = v_prev.pago_grupo_id AND tipo = 'credito'
         LIMIT 1;
        SELECT saldo_a_favor INTO v_favor FROM public.clientes WHERE id = p_cliente_id;
        RETURN jsonb_build_object(
          'id', v_prev.id,
          'credito_id', v_prev_cred_id,
          'pago_grupo_id', v_prev.pago_grupo_id,
          'nuevo_saldo', v_prev.saldo_usd,
          'nuevo_saldo_favor', coalesce(v_favor, 0),
          'idempotent', true
        );
      END IF;
      RETURN jsonb_build_object('id', v_prev.id, 'nuevo_saldo', v_prev.saldo_usd, 'idempotent', true);
    END IF;
  END IF;

  -- Aviso de posible pago repetido en los últimos 15 minutos
  IF NOT coalesce(p_confirmar_duplicado, false) THEN
    SELECT id, creado_en, referencia INTO v_igual
      FROM public.cuentas_por_cobrar
     WHERE cliente_id = p_cliente_id AND tipo = 'abono'
       AND round(monto_usd, 2) = round(p_monto, 2)
       AND creado_en >= now() - interval '15 minutes'
     ORDER BY creado_en DESC
     LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('posible_duplicado', jsonb_build_object(
        'id', v_igual.id, 'creado_en', v_igual.creado_en, 'referencia', v_igual.referencia));
    END IF;
  END IF;

  -- Saldos reales actuales (deuda y saldo a favor) dentro del mismo turno
  SELECT greatest(0, coalesce(sum(case when tipo = 'cargo' then monto_usd
                                       when tipo = 'abono' then -monto_usd else 0 end), 0)),
         greatest(0, coalesce(sum(case when tipo = 'credito' then monto_usd
                                       when tipo = 'abono' and forma_pago_abono = 'Saldo a favor' then -monto_usd
                                       when tipo in ('devolucion_credito', 'consumo_credito') then -monto_usd
                                       else 0 end), 0))
    INTO v_saldo, v_favor
    FROM public.cuentas_por_cobrar
   WHERE cliente_id = p_cliente_id;

  IF v_excedente > 0.005 THEN
    -- Guardarraíl G1: si otro operador cobró antes y la deuda ya no coincide con lo que vio la pantalla,
    -- frenar en vez de guardar un reparto viejo.
    IF v_saldo <= 0 OR abs(v_monto - v_saldo) > 0.015 THEN
      RAISE EXCEPTION 'DEUDA_CAMBIO_REINTENTAR:%', round(v_saldo, 2) USING errcode = 'P0001';
    END IF;
    v_monto := v_saldo; -- Guardarraíl G2: salda exacto, 0 pagos de más
  ELSE
    IF round(v_monto, 2) = round(v_saldo, 2) THEN
      v_monto := v_saldo;
    ELSIF v_monto > v_saldo THEN
      IF v_monto - v_saldo < 0.015 THEN
        v_monto := v_saldo;
      ELSE
        RAISE EXCEPTION 'MONTO_SUPERA_SALDO:%', round(v_saldo, 2) USING errcode = 'P0001';
      END IF;
    END IF;
    IF v_monto <= 0 THEN
      RAISE EXCEPTION 'MONTO_SUPERA_SALDO:%', round(v_saldo, 2) USING errcode = 'P0001';
    END IF;
  END IF;

  v_nuevo := greatest(0, round(v_saldo - v_monto, 4));

  IF v_excedente > 0.005 THEN
    v_grupo_id := gen_random_uuid();
    v_favor_nuevo := round(v_favor + v_excedente, 4);
  ELSE
    v_favor_nuevo := v_favor;
  END IF;

  -- Fila 1: Abono que cubre la deuda
  INSERT INTO public.cuentas_por_cobrar (
    cliente_id, despacho_id, tipo, monto_usd, forma_pago_abono, referencia,
    saldo_usd, descripcion, registrado_por, idempotency_key, pago_grupo_id
  ) VALUES (
    p_cliente_id, p_despacho_id, 'abono', v_monto, p_forma_pago, p_referencia,
    v_nuevo, coalesce(nullif(p_descripcion, ''), 'Abono recibido'), p_registrado_por,
    nullif(p_idempotency_key, ''), v_grupo_id
  ) RETURNING id INTO v_id;

  -- Fila 2 (solo si hay sobrante a favor): Crédito enlazado por pago_grupo_id
  IF v_excedente > 0.005 THEN
    INSERT INTO public.cuentas_por_cobrar (
      cliente_id, despacho_id, tipo, monto_usd, forma_pago_abono, referencia,
      saldo_usd, descripcion, registrado_por, idempotency_key, pago_grupo_id
    ) VALUES (
      p_cliente_id, null, 'credito', v_excedente, coalesce(v_fp_exc, p_forma_pago), p_referencia,
      v_favor_nuevo,
      coalesce(v_desc_exc, format('Sobrante a saldo a favor (de pago total $%s)', to_char(round(v_monto + v_excedente, 2), 'FM999999990.00'))),
      p_registrado_por,
      case when nullif(p_idempotency_key, '') is not null then p_idempotency_key || ':favor' else null end,
      v_grupo_id
    ) RETURNING id INTO v_cred_id;

    INSERT INTO public.auditoria (
      usuario_id, usuario_nombre, usuario_rol, categoria, accion, descripcion,
      entidad_tipo, entidad_id, meta, ip_origen
    ) VALUES (
      p_registrado_por, p_usuario_nombre, p_usuario_rol, 'FINANZAS', 'REGISTRAR_ABONO_CON_SOBRANTE',
      format('Pago recibido de $%s para cliente %s: $%s abonados a deuda y $%s a saldo a favor',
             round(v_monto + v_excedente, 2), p_cliente_id, round(v_monto, 2), round(v_excedente, 2)),
      'cliente', p_cliente_id,
      (coalesce(p_meta, '{}'::jsonb) - 'excedente_a_favor' - 'forma_pago_excedente' - 'descripcion_excedente')
        || jsonb_build_object(
          'abono_id', v_id, 'credito_id', v_cred_id, 'pago_grupo_id', v_grupo_id,
          'monto_abono', v_monto, 'monto_excedente', v_excedente, 'monto_total', round(v_monto + v_excedente, 4),
          'forma_pago', p_forma_pago, 'forma_pago_excedente', coalesce(v_fp_exc, p_forma_pago),
          'referencia', p_referencia, 'despacho_id', p_despacho_id,
          'saldo_anterior', v_saldo, 'saldo_nuevo', v_nuevo,
          'saldo_favor_anterior', v_favor, 'saldo_favor_nuevo', v_favor_nuevo,
          'idempotency_key', nullif(p_idempotency_key, ''), 'atomico', true
        ),
      p_ip
    );

    RETURN jsonb_build_object(
      'id', v_id,
      'credito_id', v_cred_id,
      'pago_grupo_id', v_grupo_id,
      'nuevo_saldo', v_nuevo,
      'nuevo_saldo_favor', v_favor_nuevo,
      'saldo_anterior', v_saldo,
      'monto', v_monto,
      'excedente_a_favor', v_excedente,
      'idempotent', false
    );
  END IF;

  -- Flujo tradicional sin sobrante a favor (idéntico al anterior)
  INSERT INTO public.auditoria (
    usuario_id, usuario_nombre, usuario_rol, categoria, accion, descripcion,
    entidad_tipo, entidad_id, meta, ip_origen
  ) VALUES (
    p_registrado_por, p_usuario_nombre, p_usuario_rol, 'FINANZAS', 'REGISTRAR_ABONO',
    format('Abono de $%s registrado para cliente %s', round(v_monto, 2), p_cliente_id),
    'cliente', p_cliente_id,
    coalesce(p_meta, '{}'::jsonb) || jsonb_build_object(
      'abono_id', v_id, 'monto', v_monto, 'forma_pago', p_forma_pago, 'referencia', p_referencia,
      'despacho_id', p_despacho_id, 'saldo_anterior', v_saldo, 'saldo_nuevo', v_nuevo,
      'idempotency_key', nullif(p_idempotency_key, ''), 'atomico', true),
    p_ip
  );

  RETURN jsonb_build_object('id', v_id, 'nuevo_saldo', v_nuevo, 'saldo_anterior', v_saldo,
                            'monto', v_monto, 'idempotent', false);
END;
$$;

REVOKE ALL ON FUNCTION public.cxc_registrar_abono_atomico(uuid, numeric, text, text, text, uuid, uuid, text, text, text, boolean, text, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cxc_registrar_abono_atomico(uuid, numeric, text, text, text, uuid, uuid, text, text, text, boolean, text, jsonb) TO service_role;

-- 5) Anulación atómica en pareja (abono + saldo a favor del mismo pago_grupo_id)
CREATE OR REPLACE FUNCTION public.cxc_anular_pago_dividido(
  p_movimiento_id  uuid,
  p_cuenta_id      uuid,
  p_usuario_id     uuid,
  p_usuario_nombre text,
  p_usuario_rol    text,
  p_motivo         text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mov      record;
  v_abono    record;
  v_credito  record;
  v_favor    numeric;
  v_deuda    numeric;
  v_copias   jsonb;
BEGIN
  IF char_length(trim(coalesce(p_motivo, ''))) < 10 THEN
    RAISE EXCEPTION 'MOTIVO_REQUERIDO' USING errcode = 'P0001';
  END IF;

  SELECT * INTO v_mov FROM public.cuentas_por_cobrar WHERE id = p_movimiento_id FOR UPDATE;
  IF NOT FOUND OR (p_cuenta_id IS NOT NULL AND v_mov.cuenta_id IS DISTINCT FROM p_cuenta_id) THEN
    RAISE EXCEPTION 'MOVIMIENTO_NO_ENCONTRADO' USING errcode = 'P0001';
  END IF;
  IF v_mov.pago_grupo_id IS NULL THEN
    RAISE EXCEPTION 'NO_ES_PAGO_DIVIDIDO' USING errcode = 'P0001';
  END IF;

  -- Turno del cliente y bloqueo de todas las filas del grupo
  PERFORM 1 FROM public.clientes WHERE id = v_mov.cliente_id FOR UPDATE;
  PERFORM 1 FROM public.cuentas_por_cobrar WHERE pago_grupo_id = v_mov.pago_grupo_id FOR UPDATE;

  SELECT * INTO v_abono
    FROM public.cuentas_por_cobrar
   WHERE pago_grupo_id = v_mov.pago_grupo_id AND tipo = 'abono'
   LIMIT 1;
  SELECT * INTO v_credito
    FROM public.cuentas_por_cobrar
   WHERE pago_grupo_id = v_mov.pago_grupo_id AND tipo = 'credito'
   LIMIT 1;

  -- Guardarraíl G7: si el cliente ya consumió todo o parte del saldo a favor de este pago,
  -- prohibido anular el pago completo.
  IF v_credito.id IS NOT NULL THEN
    SELECT greatest(0, coalesce(sum(case when tipo = 'credito' then monto_usd
                                         when tipo = 'abono' and forma_pago_abono = 'Saldo a favor' then -monto_usd
                                         when tipo in ('devolucion_credito', 'consumo_credito') then -monto_usd
                                         else 0 end), 0))
      INTO v_favor
      FROM public.cuentas_por_cobrar
     WHERE cliente_id = v_mov.cliente_id;

    IF v_favor < v_credito.monto_usd - 0.005 THEN
      RAISE EXCEPTION 'CREDITO_PAREJA_YA_USADO:%:%', round(v_credito.monto_usd, 2), round(v_favor, 2) USING errcode = 'P0001';
    END IF;
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(c.*) ORDER BY c.tipo), '[]'::jsonb)
    INTO v_copias
    FROM public.cuentas_por_cobrar c
   WHERE c.pago_grupo_id = v_mov.pago_grupo_id;

  -- El disparador trg_archivar_cxc_borrado archiva cada fila borrada con estos datos
  PERFORM set_config('cxc.motivo', trim(p_motivo), true);
  PERFORM set_config('cxc.usuario_id', p_usuario_id::text, true);
  PERFORM set_config('cxc.usuario_nombre', coalesce(p_usuario_nombre, ''), true);
  PERFORM set_config('cxc.origen', 'anular_pago_dividido', true);

  DELETE FROM public.cuentas_por_cobrar WHERE pago_grupo_id = v_mov.pago_grupo_id;

  SELECT saldo_pendiente, saldo_a_favor INTO v_deuda, v_favor
    FROM public.clientes
   WHERE id = v_mov.cliente_id;

  INSERT INTO public.auditoria (
    usuario_id, usuario_nombre, usuario_rol, categoria, accion, descripcion,
    entidad_tipo, entidad_id, meta
  ) VALUES (
    p_usuario_id, p_usuario_nombre, p_usuario_rol, 'FINANZAS', 'ANULAR_PAGO_DIVIDIDO',
    format('Pago dividido anulado ($%s abono + $%s saldo a favor). Motivo: %s',
           round(coalesce(v_abono.monto_usd, 0), 2), round(coalesce(v_credito.monto_usd, 0), 2), trim(p_motivo)),
    'cliente', v_mov.cliente_id,
    jsonb_build_object(
      'pago_grupo_id', v_mov.pago_grupo_id,
      'abono_id', v_abono.id,
      'credito_id', v_credito.id,
      'monto_abono', coalesce(v_abono.monto_usd, 0),
      'monto_credito', coalesce(v_credito.monto_usd, 0),
      'monto_total', round(coalesce(v_abono.monto_usd, 0) + coalesce(v_credito.monto_usd, 0), 4),
      'motivo', trim(p_motivo),
      'copias', v_copias,
      'nuevo_saldo_pendiente', coalesce(v_deuda, 0),
      'nuevo_saldo_favor', coalesce(v_favor, 0),
      'atomico', true
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'anulado_pareja', true,
    'pago_grupo_id', v_mov.pago_grupo_id,
    'cliente_id', v_mov.cliente_id,
    'monto_abono', coalesce(v_abono.monto_usd, 0),
    'monto_credito', coalesce(v_credito.monto_usd, 0),
    'monto', round(coalesce(v_abono.monto_usd, 0) + coalesce(v_credito.monto_usd, 0), 4),
    'nuevo_saldo_pendiente', coalesce(v_deuda, 0),
    'nuevo_saldo_favor', coalesce(v_favor, 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cxc_anular_pago_dividido(uuid, uuid, uuid, text, text, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cxc_anular_pago_dividido(uuid, uuid, uuid, text, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
