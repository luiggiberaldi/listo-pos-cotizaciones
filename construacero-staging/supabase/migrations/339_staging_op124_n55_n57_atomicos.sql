-- =============================================================================
-- 339_staging_op124_n55_n57_atomicos.sql (STAGING — OP-2026-124)
-- =============================================================================
-- 1) N55: aprobar_despacho_inventario_atomico rechaza aprobar un despacho sin
--    ninguna línea en notas_despacho_items (DESPACHO_SIN_PRODUCTOS).
--    (Si el despacho tiene líneas de servicios/externos sin producto_id, SÍ pasa.)
-- 2) N57: revertir_despacho_inventario_atomica unifica en una sola transacción
--    "todo o nada" el reingreso de inventario (+Kardex), el borrado de CxC
--    (cuyos triggers recalculan saldo_pendiente y archivan el borrado),
--    el borrado de comisión 238b si existiera, el cambio de estado, el motivo,
--    flete_pagado = FALSE y la limpieza de forma_pago / forma_pago_cliente COD.
-- 3) Seguridad (OP-085 / INC-004): permisos exclusivamente para service_role.
-- =============================================================================

BEGIN;

-- 1. N55: Guard en aprobar_despacho_inventario_atomico
CREATE OR REPLACE FUNCTION public.aprobar_despacho_inventario_atomico(
  p_despacho_id uuid,
  p_usuario_id uuid,
  p_usuario_nombre text,
  p_usuario_color text DEFAULT NULL::text,
  p_solo_validar boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_despacho     RECORD;
  v_cfg          RECORD;
  v_item         RECORD;
  v_producto     RECORD;
  v_lote_id      UUID := gen_random_uuid();
  v_productos    JSONB := '[]'::JSONB;
  v_alertas      JSONB := '[]'::JSONB;
  v_nuevo_stock  NUMERIC(12,4);
  v_nivel        TEXT;
  v_movimientos  INTEGER := 0;
  v_con_alertas  BOOLEAN := FALSE;
  v_solo_validar BOOLEAN := COALESCE(p_solo_validar, FALSE);
  v_usuario_fk   UUID;
BEGIN
  IF p_despacho_id IS NULL THEN
    RAISE EXCEPTION 'DESPACHO_ID_OBLIGATORIO';
  END IF;
  IF p_usuario_id IS NULL OR p_usuario_nombre IS NULL OR char_length(trim(p_usuario_nombre)) = 0 THEN
    RAISE EXCEPTION 'USUARIO_AUDITORIA_OBLIGATORIO';
  END IF;

  SELECT id, cuenta_id, estado, numero
  INTO v_despacho
  FROM public.notas_despacho
  WHERE id = p_despacho_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESPACHO_NO_ENCONTRADO';
  END IF;
  IF v_despacho.estado <> 'pendiente' THEN
    RAISE EXCEPTION 'ESTADO_INVALIDO: solo pendiente→despachada (estado actual: %)', v_despacho.estado;
  END IF;

  -- OP-2026-124 (N55): impedir aprobar un despacho sin ninguna línea de producto guardada.
  IF NOT EXISTS (
    SELECT 1 FROM public.notas_despacho_items WHERE despacho_id = p_despacho_id
  ) THEN
    RAISE EXCEPTION 'DESPACHO_SIN_PRODUCTOS: el despacho #% no tiene productos registrados y no puede aprobarse', v_despacho.numero;
  END IF;

  SELECT u.id INTO v_usuario_fk
  FROM public.usuarios u
  WHERE u.id = p_usuario_id AND u.activo = TRUE
    AND (v_despacho.cuenta_id IS NULL OR u.cuenta_id = v_despacho.cuenta_id)
  LIMIT 1;
  IF v_usuario_fk IS NULL THEN
    SELECT u.id INTO v_usuario_fk
    FROM public.usuarios u
    WHERE u.activo = TRUE
      AND (v_despacho.cuenta_id IS NULL OR u.cuenta_id = v_despacho.cuenta_id)
      AND u.rol IN ('supervisor', 'administracion', 'jefe', 'desarrollador')
    ORDER BY u.nombre LIMIT 1;
  END IF;
  IF v_usuario_fk IS NULL THEN
    RAISE EXCEPTION 'USUARIO_KARDEX_NO_ENCONTRADO';
  END IF;

  SELECT COALESCE(cn.permitir_stock_negativo, FALSE) AS permitir_negativo
  INTO v_cfg
  FROM public.configuracion_negocio cn
  WHERE cn.cuenta_id = v_despacho.cuenta_id
  LIMIT 1;

  -- N27/N28/N31: incluye préstamos e ítems netos (tras eventuales reaperturas).
  FOR v_item IN
    SELECT producto_id, nombre_snap, cantidad
    FROM public.obtener_items_netos_despacho(p_despacho_id)
  LOOP
    SELECT id, nombre, stock_actual, stock_minimo, activo, cuenta_id
    INTO v_producto
    FROM public.productos
    WHERE id = v_item.producto_id
      AND (v_despacho.cuenta_id IS NULL OR cuenta_id = v_despacho.cuenta_id)
    FOR UPDATE;

    IF NOT FOUND OR v_producto.activo IS NOT TRUE THEN
      RAISE EXCEPTION 'PRODUCTO_NO_DISPONIBLE: %', v_item.nombre_snap;
    END IF;
    IF v_item.cantidad <= 0 THEN
      RAISE EXCEPTION 'CANTIDAD_INVALIDA: %', v_item.nombre_snap;
    END IF;

    v_nuevo_stock := ROUND((COALESCE(v_producto.stock_actual, 0) - v_item.cantidad)::NUMERIC, 4);

    v_nivel := CASE
      WHEN v_nuevo_stock < 0 THEN 'NEGATIVO'
      WHEN v_nuevo_stock < COALESCE(v_producto.stock_minimo, 0) THEN 'BAJO'
      ELSE NULL
    END;

    v_productos := v_productos || jsonb_build_object(
      'producto_id',   v_producto.id,
      'nombre',        v_producto.nombre,
      'stock_antes',   COALESCE(v_producto.stock_actual, 0),
      'requerido',     v_item.cantidad,
      'stock_despues', v_nuevo_stock,
      'nivel_alerta',  v_nivel
    );

    IF v_nivel IS NOT NULL THEN
      v_con_alertas := TRUE;
      v_alertas := v_alertas || jsonb_build_object(
        'producto_id',   v_producto.id,
        'nombre',        v_producto.nombre,
        'cantidad',      v_item.cantidad,
        'stock_antes',   COALESCE(v_producto.stock_actual, 0),
        'stock_despues', v_nuevo_stock,
        'nivel',         v_nivel
      );
    END IF;

    IF NOT v_solo_validar THEN
      UPDATE public.productos
      SET stock_actual = v_nuevo_stock,
          actualizado_en = now()
      WHERE id = v_producto.id;

      INSERT INTO public.inventario_movimientos (
        lote_id, tipo, motivo, motivo_tipo,
        producto_id, producto_nombre, cantidad,
        stock_anterior, stock_nuevo,
        usuario_id, usuario_nombre, usuario_color, cuenta_id
      ) VALUES (
        v_lote_id,
        'egreso',
        CASE
          WHEN v_nuevo_stock < 0 THEN 'Despacho #' || v_despacho.numero || ' aprobado [STOCK NEGATIVO]'
          ELSE 'Despacho #' || v_despacho.numero || ' aprobado'
        END,
        'venta',
        v_producto.id,
        COALESCE(v_item.nombre_snap, v_producto.nombre),
        v_item.cantidad,
        COALESCE(v_producto.stock_actual, 0),
        v_nuevo_stock,
        v_usuario_fk,
        trim(p_usuario_nombre),
        p_usuario_color,
        v_producto.cuenta_id
      );

      v_movimientos := v_movimientos + 1;
    END IF;
  END LOOP;

  IF v_solo_validar THEN
    RETURN jsonb_build_object(
      'ok', TRUE,
      'solo_validar', TRUE,
      'despacho_id', p_despacho_id,
      'venta_anticipada', COALESCE(v_cfg.permitir_negativo, FALSE),
      'productos', v_productos,
      'alertas_stock', v_alertas,
      'con_alertas', v_con_alertas
    );
  END IF;

  UPDATE public.notas_despacho
  SET estado = 'despachada',
      despachada_en = COALESCE(despachada_en, now()),
      aprobado_por_nombre = trim(p_usuario_nombre),
      alerta_stock = v_con_alertas,
      alerta_stock_items = CASE WHEN v_con_alertas THEN v_alertas ELSE NULL END,
      egreso_lote_id = v_lote_id
  WHERE id = p_despacho_id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'despacho_id', p_despacho_id,
    'lote_id', v_lote_id,
    'movimientos', v_movimientos,
    'venta_anticipada', COALESCE(v_cfg.permitir_negativo, FALSE),
    'productos', v_productos,
    'alertas_stock', v_alertas,
    'con_alertas', v_con_alertas,
    'alerta_stock', v_con_alertas,
    'bloqueo_aplicado', TRUE,
    'faltantes', '[]'::JSONB,
    'con_faltantes', FALSE
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.aprobar_despacho_inventario_atomico(uuid, uuid, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aprobar_despacho_inventario_atomico(uuid, uuid, text, text, boolean) TO service_role;

-- 2. N57: Reversión atómica completa (inventario + CxC + comisión 238b + motivo + COD)
DROP FUNCTION IF EXISTS public.revertir_despacho_inventario_atomica(uuid, text, uuid, text, text);

CREATE OR REPLACE FUNCTION public.revertir_despacho_inventario_atomica(
  p_despacho_id uuid,
  p_nuevo_estado text,
  p_usuario_id uuid,
  p_usuario_nombre text,
  p_usuario_color text DEFAULT NULL::text,
  p_motivo text DEFAULT NULL::text,
  p_forma_pago text DEFAULT NULL::text,
  p_forma_pago_cliente text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_despacho    RECORD;
  v_producto    RECORD;
  v_item        RECORD;
  v_lote_id     UUID := gen_random_uuid();
  v_movimientos INTEGER := 0;
  v_cxc_count   INTEGER := 0;
  v_com_count   INTEGER := 0;
  v_nuevo_stock NUMERIC(12,4);
  v_usuario_fk  UUID;
BEGIN
  IF p_despacho_id IS NULL OR p_nuevo_estado NOT IN ('pendiente', 'anulada') THEN
    RAISE EXCEPTION 'PARAMETROS_REVERSA_DESPACHO_INVALIDOS';
  END IF;

  IF p_usuario_id IS NULL OR p_usuario_nombre IS NULL OR char_length(trim(p_usuario_nombre)) = 0 THEN
    RAISE EXCEPTION 'USUARIO_AUDITORIA_OBLIGATORIO';
  END IF;

  SELECT *
  INTO v_despacho
  FROM public.notas_despacho
  WHERE id = p_despacho_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESPACHO_NO_ENCONTRADO';
  END IF;

  IF v_despacho.estado <> 'despachada' THEN
    RAISE EXCEPTION 'ESTADO_INVALIDO: Solo se puede revertir un despacho aprobado (estado actual: %)', v_despacho.estado;
  END IF;

  IF COALESCE(v_despacho.flete_pagado, FALSE) THEN
    RAISE EXCEPTION 'FLETE_PAGADO: Revierte primero la liquidación del transportista antes de devolver o anular el despacho';
  END IF;

  PERFORM public.verificar_prestamos_despacho_reaperturable(p_despacho_id);

  SELECT u.id INTO v_usuario_fk
  FROM public.usuarios u
  WHERE u.id = p_usuario_id AND u.activo = TRUE
    AND (v_despacho.cuenta_id IS NULL OR u.cuenta_id = v_despacho.cuenta_id)
  LIMIT 1;
  IF v_usuario_fk IS NULL THEN
    SELECT u.id INTO v_usuario_fk
    FROM public.usuarios u
    WHERE u.activo = TRUE
      AND (v_despacho.cuenta_id IS NULL OR u.cuenta_id = v_despacho.cuenta_id)
      AND u.rol IN ('supervisor', 'administracion', 'jefe', 'desarrollador')
    ORDER BY u.nombre LIMIT 1;
  END IF;
  IF v_usuario_fk IS NULL THEN
    RAISE EXCEPTION 'USUARIO_KARDEX_NO_ENCONTRADO';
  END IF;

  -- 1) Reingreso de inventario + Kardex
  FOR v_item IN
    SELECT producto_id, nombre_snap, cantidad
    FROM public.obtener_items_netos_despacho(p_despacho_id)
  LOOP
    SELECT id, nombre, stock_actual, activo, cuenta_id
    INTO v_producto
    FROM public.productos
    WHERE id = v_item.producto_id
      AND (v_despacho.cuenta_id IS NULL OR cuenta_id = v_despacho.cuenta_id)
    FOR UPDATE;

    -- N33: Permitir reingreso aunque el producto esté archivado (activo = FALSE).
    IF NOT FOUND THEN
      RAISE EXCEPTION 'PRODUCTO_NO_DISPONIBLE: %', v_item.nombre_snap;
    END IF;

    v_nuevo_stock := ROUND((COALESCE(v_producto.stock_actual, 0) + v_item.cantidad)::NUMERIC, 4);

    UPDATE public.productos
    SET stock_actual = v_nuevo_stock,
        actualizado_en = now()
    WHERE id = v_producto.id;

    INSERT INTO public.inventario_movimientos (
      lote_id, tipo, motivo, motivo_tipo,
      producto_id, producto_nombre, cantidad,
      stock_anterior, stock_nuevo,
      usuario_id, usuario_nombre, usuario_color, cuenta_id
    ) VALUES (
      v_lote_id,
      'ingreso',
      CASE
        WHEN p_nuevo_estado = 'anulada' THEN 'Anulación de despacho #' || v_despacho.numero
        ELSE 'Despacho #' || v_despacho.numero || ' devuelto a pendiente'
      END,
      'venta',
      v_producto.id,
      COALESCE(v_item.nombre_snap, v_producto.nombre),
      v_item.cantidad,
      COALESCE(v_producto.stock_actual, 0),
      v_nuevo_stock,
      v_usuario_fk,
      trim(p_usuario_nombre),
      p_usuario_color,
      v_producto.cuenta_id
    );

    v_movimientos := v_movimientos + 1;
  END LOOP;

  -- 2) Borrar movimientos CxC del despacho en la misma transacción.
  --    Los triggers de cuentas_por_cobrar recalculan saldo_pendiente del cliente
  --    y respaldan las filas borradas dentro de esta misma transacción.
  DELETE FROM public.cuentas_por_cobrar
  WHERE despacho_id = p_despacho_id;
  GET DIAGNOSTICS v_cxc_count = ROW_COUNT;

  -- 3) Borrar comisión 238b si existiera (las comisiones legacy se conservan).
  DELETE FROM public.comisiones
  WHERE despachoid = p_despacho_id
    AND calculo_version = '238b';
  GET DIAGNOSTICS v_com_count = ROW_COUNT;

  -- 4) Actualizar estado, motivo, flete_pagado y metadatos COD en la misma transacción.
  UPDATE public.notas_despacho
  SET estado = p_nuevo_estado,
      entregada_en = NULL,
      alerta_stock = FALSE,
      alerta_stock_items = NULL,
      egreso_lote_id = NULL,
      flete_pagado = FALSE,
      motivo_devolucion = CASE
        WHEN p_nuevo_estado = 'pendiente' AND p_motivo IS NOT NULL AND char_length(trim(p_motivo)) > 0
          THEN trim(p_motivo)
        ELSE motivo_devolucion
      END,
      motivo_anulacion = CASE
        WHEN p_nuevo_estado = 'anulada' AND p_motivo IS NOT NULL AND char_length(trim(p_motivo)) > 0
          THEN trim(p_motivo)
        ELSE motivo_anulacion
      END,
      forma_pago = COALESCE(p_forma_pago, forma_pago),
      forma_pago_cliente = COALESCE(p_forma_pago_cliente, forma_pago_cliente)
  WHERE id = p_despacho_id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'despacho_id', p_despacho_id,
    'nuevo_estado', p_nuevo_estado,
    'lote_id', v_lote_id,
    'movimientos', v_movimientos,
    'reingreso_aplicado', TRUE,
    'finanzas_revertidas', TRUE,
    'cxc_movimientos_eliminados', v_cxc_count,
    'comisiones_eliminadas', v_com_count
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.revertir_despacho_inventario_atomica(uuid, text, uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revertir_despacho_inventario_atomica(uuid, text, uuid, text, text, text, text, text) TO service_role;

COMMIT;
