// scripts/verify-op113-fase3-staging.mjs — Contratos SQL de OP-2026-113 Fase 3 (reasignación atómica) contra STAGING.
// Cada escenario se arma dentro de una transacción que termina en ROLLBACK: no deja datos.
// Uso: node scripts/verify-op113-fase3-staging.mjs
import { sqlStaging } from './op113-sql-staging.mjs'

const resultados = []
// Preparación común: empresa de prueba, 3 vendedores (A dueño, B nuevo, G guardia), un cliente de A y
// 4 despachos existentes reasignados a ese cliente (sin sus comisiones originales), todo dentro de la transacción.
const PREP = `
  SELECT u.cuenta_id INTO v_cuenta FROM public.usuarios u
   WHERE u.activo AND u.rol = 'vendedor'
     AND EXISTS (SELECT 1 FROM public.notas_despacho d WHERE d.cuenta_id = u.cuenta_id)
   GROUP BY u.cuenta_id HAVING count(*) >= 3 ORDER BY count(*) DESC LIMIT 1;
  SELECT array_agg(id ORDER BY id) INTO v_vends FROM (SELECT id FROM public.usuarios WHERE cuenta_id = v_cuenta AND activo AND rol = 'vendedor' ORDER BY id LIMIT 3) z;
  v_a := v_vends[1]; v_b := v_vends[2]; v_g := v_vends[3];
  SELECT u.cuenta_id INTO v_otra FROM public.usuarios u WHERE u.cuenta_id <> v_cuenta AND u.activo LIMIT 1;
  SELECT id INTO v_ajeno FROM public.usuarios WHERE cuenta_id = v_otra AND activo LIMIT 1;
  PERFORM set_config('app.skip_audit_triggers', '1', true);
  PERFORM set_config('app.restaurando_respaldo', 'on', true);  -- solo para sembrar comisiones de prueba
  INSERT INTO public.clientes (nombre, vendedor_id, cuenta_id, activo) VALUES ('OP113 F3 cliente', v_a, v_cuenta, true) RETURNING id INTO v_cli;
  INSERT INTO public.clientes (nombre, vendedor_id, cuenta_id, activo) VALUES ('OP113 F3 cliente 2', v_a, v_cuenta, true) RETURNING id INTO v_cli2;
  SELECT array_agg(id ORDER BY id) INTO v_desp FROM (SELECT id FROM public.notas_despacho WHERE cuenta_id = v_cuenta ORDER BY creado_en DESC LIMIT 5) z;
  DELETE FROM public.comision_liberaciones WHERE comision_id IN (SELECT id FROM public.comisiones WHERE despachoid = ANY(v_desp));
  DELETE FROM public.comisiones WHERE despachoid = ANY(v_desp);
  UPDATE public.notas_despacho SET cliente_id = v_cli WHERE id = ANY(v_desp[1:4]);
  UPDATE public.notas_despacho SET cliente_id = v_cli2 WHERE id = v_desp[5];
  -- D1 normal: comisión de A generada $10 (+ una liberación)
  INSERT INTO public.comisiones (despachoid, vendedorid, cuentaid, cotizacionid, totalcomision, estado, montopagado)
    VALUES (v_desp[1], v_a, v_cuenta, (SELECT cotizacion_id FROM public.notas_despacho WHERE id = v_desp[1]), 10, 'generada', 0) RETURNING id INTO k_normal;
  INSERT INTO public.comision_liberaciones (comision_id, despacho_id, vendedor_id, cuenta_id, monto, tipo)
    VALUES (k_normal, v_desp[1], v_a, v_cuenta, 10, 'contado');
  -- D2 sábado: fila del dueño A ($6) + fila del vendedor de guardia G ($4)
  INSERT INTO public.comisiones (despachoid, vendedorid, cuentaid, cotizacionid, totalcomision, estado, montopagado, calculo_evidencia)
    VALUES (v_desp[2], v_a, v_cuenta, (SELECT cotizacion_id FROM public.notas_despacho WHERE id = v_desp[2]), 6, 'generada', 0, jsonb_build_object('split_designado', true, 'split_designado_id', v_g)) RETURNING id INTO k_sab_dueno;
  INSERT INTO public.comisiones (despachoid, vendedorid, cuentaid, cotizacionid, totalcomision, estado, montopagado, calculo_evidencia)
    VALUES (v_desp[2], v_g, v_cuenta, (SELECT cotizacion_id FROM public.notas_despacho WHERE id = v_desp[2]), 4, 'generada', 0, jsonb_build_object('split_designado', true, 'split_designado_id', v_g)) RETURNING id INTO k_sab_guardia;
  -- D3 con pago: comisión de A con $5 pagados
  INSERT INTO public.comisiones (despachoid, vendedorid, cuentaid, cotizacionid, totalcomision, estado, montopagado)
    VALUES (v_desp[3], v_a, v_cuenta, (SELECT cotizacion_id FROM public.notas_despacho WHERE id = v_desp[3]), 8, 'pendiente', 5) RETURNING id INTO k_pagada;
  -- D4 choque: A y B ya tienen comisión en el mismo despacho
  INSERT INTO public.comisiones (despachoid, vendedorid, cuentaid, cotizacionid, totalcomision, estado, montopagado)
    VALUES (v_desp[4], v_a, v_cuenta, (SELECT cotizacion_id FROM public.notas_despacho WHERE id = v_desp[4]), 3, 'cta_cobrar', 0) RETURNING id INTO k_choque_a;
  INSERT INTO public.comisiones (despachoid, vendedorid, cuentaid, cotizacionid, totalcomision, estado, montopagado)
    VALUES (v_desp[4], v_b, v_cuenta, (SELECT cotizacion_id FROM public.notas_despacho WHERE id = v_desp[4]), 2, 'cta_cobrar', 0);
  -- D5 (cliente 2): comisión de A pendiente $7
  INSERT INTO public.comisiones (despachoid, vendedorid, cuentaid, cotizacionid, totalcomision, estado, montopagado)
    VALUES (v_desp[5], v_a, v_cuenta, (SELECT cotizacion_id FROM public.notas_despacho WHERE id = v_desp[5]), 7, 'pendiente', 0) RETURNING id INTO k_cli2;
  PERFORM set_config('app.skip_audit_triggers', '0', true);
  PERFORM set_config('app.restaurando_respaldo', 'off', true);
  SELECT round(sum(totalcomision), 2) INTO v_suma_antes FROM public.comisiones;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM set_config('request.headers', json_build_object('x-operator-id', v_b::text, 'x-operator-nombre', 'OP113 F3')::text, true);
`
const vend = (id) => `(SELECT vendedorid FROM public.comisiones WHERE id = ${id})`

async function prueba(codigo, descripcion, cuerpo) {
  const sql = `
BEGIN;
DO $op113$
DECLARE
  v_cuenta UUID; v_otra UUID; v_ajeno UUID; v_vends UUID[]; v_a UUID; v_b UUID; v_g UUID; v_cli UUID; v_cli2 UUID; v_desp UUID[];
  k_normal UUID; k_sab_dueno UUID; k_sab_guardia UUID; k_pagada UUID; k_choque_a UUID; k_cli2 UUID;
  v_suma_antes NUMERIC; v_res JSONB; v_ok BOOLEAN; v_err TEXT;
BEGIN
  ${PREP}
  ${cuerpo}
END $op113$;
ROLLBACK;`
  try {
    await sqlStaging(sql, true)
    resultados.push(true); console.log(`OK    ${codigo} — ${descripcion}`)
  } catch (e) {
    resultados.push(false); console.log(`FALLA ${codigo} — ${descripcion}\n      ${e.message.slice(0, 600)}`)
  }
}

const reasignar = (mover = 'true', motivo = "'Cliente mal asignado, prueba OP113'") =>
  `v_res := public.reasignar_cliente_atomico(v_cuenta, v_cli, v_b, ${motivo}, ${mover}, v_b);`

await prueba('F3-1', 'despacho normal: la comisión generada del dueño anterior pasa al nuevo, con su liberación', `
  ${reasignar()}
  IF ${vend('k_normal')} IS DISTINCT FROM v_b THEN RAISE EXCEPTION 'no se movió la comisión normal'; END IF;
  IF (SELECT vendedor_id FROM public.comision_liberaciones WHERE comision_id = k_normal) IS DISTINCT FROM v_b THEN RAISE EXCEPTION 'no se movió la liberación'; END IF;
  IF (SELECT vendedor_id FROM public.clientes WHERE id = v_cli) IS DISTINCT FROM v_b THEN RAISE EXCEPTION 'cliente no cambió de dueño'; END IF;
  IF (v_res->>'monto_movido')::numeric <> 16 THEN RAISE EXCEPTION 'monto movido esperado 16 (10 + 6), fue %', v_res->>'monto_movido'; END IF;`)

await prueba('F3-2', 'sábado con guardia: solo se mueve la fila del dueño; la del vendedor de guardia NO', `
  ${reasignar()}
  IF ${vend('k_sab_dueno')} IS DISTINCT FROM v_b THEN RAISE EXCEPTION 'la fila del dueño no se movió'; END IF;
  IF ${vend('k_sab_guardia')} IS DISTINCT FROM v_g THEN RAISE EXCEPTION 'SE MOVIÓ LA COMISIÓN DEL VENDEDOR DE GUARDIA'; END IF;`)

await prueba('F3-3', 'comisión con pago registrado: no se mueve y se informa', `
  ${reasignar()}
  IF ${vend('k_pagada')} IS DISTINCT FROM v_a THEN RAISE EXCEPTION 'se movió una comisión con pago'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_res->'comisiones_no_movidas') e WHERE e->>'motivo' = 'tiene pago registrado') THEN RAISE EXCEPTION 'no informó la comisión pagada'; END IF;`)

await prueba('F3-4', 'el nuevo dueño ya tiene comisión en ese despacho: no se mueve, no falla, se informa', `
  ${reasignar()}
  IF ${vend('k_choque_a')} IS DISTINCT FROM v_a THEN RAISE EXCEPTION 'movió una comisión en conflicto'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_res->'comisiones_no_movidas') e WHERE e->>'motivo' LIKE 'el nuevo dueño ya tiene%') THEN RAISE EXCEPTION 'no informó el conflicto'; END IF;`)

await prueba('F3-5', 'la suma total de comisiones no cambia (solo cambia de manos)', `
  ${reasignar()}
  IF (SELECT round(sum(totalcomision), 2) FROM public.comisiones) <> v_suma_antes THEN RAISE EXCEPTION 'la suma cambió'; END IF;`)

await prueba('F3-6', 'si se elige NO pasar comisiones: el cliente cambia de dueño y las comisiones se quedan', `
  ${reasignar('false')}
  IF (SELECT vendedor_id FROM public.clientes WHERE id = v_cli) IS DISTINCT FROM v_b THEN RAISE EXCEPTION 'cliente no cambió'; END IF;
  IF ${vend('k_normal')} IS DISTINCT FROM v_a THEN RAISE EXCEPTION 'movió comisiones sin permiso'; END IF;`)

await prueba('F3-7', 'fallo provocado a mitad (al escribir el historial): NADA cambia', `
  CREATE FUNCTION pg_temp.op113_falla() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''falla provocada''; END';
  CREATE TRIGGER op113_falla BEFORE INSERT ON public.reasignaciones_clientes FOR EACH ROW EXECUTE FUNCTION pg_temp.op113_falla();
  v_ok := false;
  BEGIN ${reasignar()} EXCEPTION WHEN OTHERS THEN v_ok := SQLERRM LIKE '%falla provocada%'; END;
  DROP TRIGGER op113_falla ON public.reasignaciones_clientes;
  IF NOT v_ok THEN RAISE EXCEPTION 'no se provocó la falla'; END IF;
  IF (SELECT vendedor_id FROM public.clientes WHERE id = v_cli) IS DISTINCT FROM v_a THEN RAISE EXCEPTION 'el cliente quedó movido tras el fallo'; END IF;
  IF ${vend('k_normal')} IS DISTINCT FROM v_a THEN RAISE EXCEPTION 'la comisión quedó movida tras el fallo'; END IF;`)

await prueba('F3-8', 'motivo de menos de 10 letras: rechazado sin cambios', `
  v_ok := false;
  BEGIN ${reasignar('true', "'corto'")} EXCEPTION WHEN OTHERS THEN v_ok := SQLERRM LIKE 'OP113_MOTIVO_CORTO%'; END;
  IF NOT v_ok THEN RAISE EXCEPTION 'aceptó motivo corto'; END IF;
  IF (SELECT vendedor_id FROM public.clientes WHERE id = v_cli) IS DISTINCT FROM v_a THEN RAISE EXCEPTION 'cambió el cliente'; END IF;`)

await prueba('F3-9', 'empresa ajena: cliente de otra cuenta y vendedor de otra cuenta son rechazados', `
  v_ok := false;
  BEGIN v_res := public.reasignar_cliente_atomico(v_otra, v_cli, v_b, 'Motivo suficientemente largo', true, v_b);
  EXCEPTION WHEN OTHERS THEN v_ok := SQLERRM LIKE 'OP113_%'; END;
  IF NOT v_ok THEN RAISE EXCEPTION 'aceptó cuenta ajena'; END IF;
  v_ok := false;
  BEGIN v_res := public.reasignar_cliente_atomico(v_cuenta, v_cli, v_ajeno, 'Motivo suficientemente largo', true, v_b);
  EXCEPTION WHEN OTHERS THEN v_ok := SQLERRM LIKE 'OP113_DESTINO_INVALIDO%'; END;
  IF NOT v_ok THEN RAISE EXCEPTION 'aceptó vendedor de otra empresa'; END IF;`)

await prueba('F3-10', 'vista previa: cuenta 2 movibles ($16) y 2 no movibles, sin cambiar nada', `
  v_res := public.preview_reasignacion_cliente(v_cuenta, v_cli, v_b);
  IF (v_res->>'movibles')::int <> 2 OR (v_res->>'monto_movible')::numeric <> 16 OR (v_res->>'no_movibles')::int <> 2 THEN
    RAISE EXCEPTION 'preview inesperado: %', v_res; END IF;
  IF ${vend('k_normal')} IS DISTINCT FROM v_a THEN RAISE EXCEPTION 'la vista previa cambió datos'; END IF;`)

await prueba('F3-11', 'reasignación masiva: los 2 clientes de A (uno inactivo) pasan a B con sus comisiones movibles, en una sola operación', `
  UPDATE public.clientes SET activo = false WHERE id = v_cli2;
  v_res := public.reasignar_clientes_bulk_atomico(v_cuenta, v_a, v_b, 'Vendedor se retira, prueba OP113', true, v_b);
  IF EXISTS (SELECT 1 FROM public.clientes WHERE id IN (v_cli, v_cli2) AND vendedor_id <> v_b) THEN RAISE EXCEPTION 'quedó algún cliente sin mover'; END IF;
  IF ${vend('k_cli2')} IS DISTINCT FROM v_b OR ${vend('k_normal')} IS DISTINCT FROM v_b THEN RAISE EXCEPTION 'faltó mover comisiones'; END IF;
  IF ${vend('k_sab_guardia')} IS DISTINCT FROM v_g THEN RAISE EXCEPTION 'movió la del vendedor de guardia'; END IF;
  IF (SELECT count(*) FROM public.reasignaciones_clientes WHERE cliente_id IN (v_cli, v_cli2)) <> 2 THEN RAISE EXCEPTION 'historial incompleto'; END IF;`)

await prueba('F3-12', 'historial y cámara: queda la reasignación con motivo y el cambio de comisión con operador', `
  ${reasignar()}
  IF NOT EXISTS (SELECT 1 FROM public.reasignaciones_clientes WHERE cliente_id = v_cli AND vendedor_origen = v_a AND vendedor_destino = v_b AND motivo LIKE 'Cliente mal asignado%') THEN RAISE EXCEPTION 'sin historial'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.auditoria_cambios WHERE tabla = 'comisiones' AND registro_id = k_normal::text AND tipo = 'UPDATE' AND operador_id = v_b) THEN RAISE EXCEPTION 'la cámara no registró el cambio de comisión'; END IF;`)

await prueba('F3-13', 'permisos reales: el servidor (service_role) puede; el navegador (authenticated) NO', `
  SET LOCAL ROLE service_role;
  ${reasignar()}
  RESET ROLE;
  IF ${vend('k_normal')} IS DISTINCT FROM v_b THEN RAISE EXCEPTION 'service_role no pudo mover'; END IF;
  SET LOCAL ROLE authenticated;
  v_ok := false;
  BEGIN v_res := public.preview_reasignacion_cliente(v_cuenta, v_cli, v_b); EXCEPTION WHEN insufficient_privilege THEN v_ok := true; END;
  RESET ROLE;
  IF NOT v_ok THEN RAISE EXCEPTION 'authenticated pudo usar la función'; END IF;`)

const fallas = resultados.filter(x => !x).length
console.log(`\n${resultados.length - fallas}/${resultados.length} pruebas OK`)
if (fallas) process.exit(1)
