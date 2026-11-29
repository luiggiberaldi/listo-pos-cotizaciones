// scripts/verify-op113-fase7-staging.mjs — Contratos SQL de OP-2026-113 Fase 7 (listados de revisión) contra STAGING.
// Cada prueba corre dentro de una transacción que termina en ROLLBACK: no deja datos.
// Uso: node scripts/verify-op113-fase7-staging.mjs
import { sqlStaging } from './op113-sql-staging.mjs'

const resultados = []
async function prueba(codigo, descripcion, cuerpo) {
  const sql = `
BEGIN;
DO $op113$
DECLARE v_cuenta UUID; v_otra UUID; v_vends UUID[]; v_a UUID; v_b UUID; v_g UUID; v_cli UUID; v_cli2 UUID; v_desp UUID[];
        v_tok TEXT; v_tel TEXT; v_doc TEXT; v_n INT; v_m TEXT[]; v_ok BOOLEAN; v_t TEXT;
BEGIN
  SELECT u.cuenta_id INTO v_cuenta FROM public.usuarios u
   WHERE u.activo AND u.rol = 'vendedor' AND EXISTS (SELECT 1 FROM public.notas_despacho d WHERE d.cuenta_id = u.cuenta_id)
   GROUP BY u.cuenta_id HAVING count(*) >= 3 ORDER BY count(*) DESC LIMIT 1;
  SELECT array_agg(id ORDER BY id) INTO v_vends FROM (SELECT id FROM public.usuarios WHERE cuenta_id = v_cuenta AND activo AND rol = 'vendedor' ORDER BY id LIMIT 3) z;
  v_a := v_vends[1]; v_b := v_vends[2]; v_g := v_vends[3];
  SELECT cuenta_id INTO v_otra FROM public.clientes WHERE cuenta_id <> v_cuenta LIMIT 1;
  v_tok := 'zq' || substr(md5(random()::text), 1, 8);
  v_tel := '0414' || lpad((floor(random() * 8999999) + 1000000)::int::text, 7, '0');
  v_doc := (floor(random() * 8999999) + 11000000)::int::text;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM set_config('app.skip_audit_triggers', '1', true);
  ${cuerpo}
END $op113$;
ROLLBACK;`
  try { await sqlStaging(sql, true); resultados.push(true); console.log(`OK    ${codigo} — ${descripcion}`) }
  catch (e) { resultados.push(false); console.log(`FALLA ${codigo} — ${descripcion}\n      ${e.message.slice(0, 500)}`) }
}
const alta = (nombre, tel = 'NULL', rif = 'NULL', cuenta = 'v_cuenta', tipo = "'natural'", vend = 'v_a') =>
  `INSERT INTO public.clientes (nombre, telefono, rif_cedula, vendedor_id, cuenta_id, activo, tipo_cliente) VALUES (${nombre}, ${tel}, ${rif}, ${vend}, ${cuenta}, true, ${tipo}) RETURNING id INTO v_cli;`
const motivosPar = `SELECT motivos INTO v_m FROM public.v_clientes_posibles_duplicados
   WHERE cuenta_id = v_cuenta AND LEAST(cliente_a_id, cliente_b_id) = LEAST(v_cli, v_cli2) AND GREATEST(cliente_a_id, cliente_b_id) = GREATEST(v_cli, v_cli2);`

await prueba('F7-1', 'comisiones: aparece la de otro vendedor; NO aparece la del vendedor de guardia del sábado ni la del dueño', `
  PERFORM set_config('app.restaurando_respaldo', 'on', true);
  ${alta("'OP113 F7 cliente ' || v_tok")}
  SELECT array_agg(id ORDER BY id) INTO v_desp FROM (SELECT id FROM public.notas_despacho WHERE cuenta_id = v_cuenta ORDER BY creado_en DESC LIMIT 2) z;
  DELETE FROM public.comision_liberaciones WHERE comision_id IN (SELECT id FROM public.comisiones WHERE despachoid = ANY(v_desp));
  DELETE FROM public.comisiones WHERE despachoid = ANY(v_desp);
  UPDATE public.notas_despacho SET cliente_id = v_cli WHERE id = ANY(v_desp);
  -- despacho 1: comisión mal asignada a B
  INSERT INTO public.comisiones (despachoid, vendedorid, cuentaid, cotizacionid, totalcomision, estado, montopagado)
    VALUES (v_desp[1], v_b, v_cuenta, (SELECT cotizacion_id FROM public.notas_despacho WHERE id = v_desp[1]), 1.5, 'generada', 0);
  -- despacho 2: sábado (dueño A + guardia G)
  INSERT INTO public.comisiones (despachoid, vendedorid, cuentaid, cotizacionid, totalcomision, estado, montopagado, calculo_evidencia)
    VALUES (v_desp[2], v_a, v_cuenta, (SELECT cotizacion_id FROM public.notas_despacho WHERE id = v_desp[2]), 6, 'generada', 0, jsonb_build_object('split_designado', true, 'split_designado_id', v_g)),
           (v_desp[2], v_g, v_cuenta, (SELECT cotizacion_id FROM public.notas_despacho WHERE id = v_desp[2]), 4, 'generada', 0, jsonb_build_object('split_designado', true, 'split_designado_id', v_g));
  SELECT count(*), max(vendedor_comision_id::text) INTO v_n, v_t FROM public.v_comisiones_distintas_dueno WHERE cliente_id = v_cli;
  IF v_n <> 1 OR v_t <> v_b::text THEN RAISE EXCEPTION 'esperaba solo la comisión de B; hay % (vendedor %)', v_n, v_t; END IF;
  IF (SELECT monto FROM public.v_comisiones_distintas_dueno WHERE cliente_id = v_cli) <> 1.5 THEN RAISE EXCEPTION 'monto incorrecto'; END IF;`)

await prueba('F7-2', 'duplicados: detecta pareja por documento (cédula vs RIF con verificador), por teléfono y por nombre', `
  ${alta("'Ferretería El ' || v_tok || ', C.A.'", 'v_tel', "'V-' || v_doc")}
  v_cli2 := v_cli;
  ${alta("'FERRETERIA ' || upper(v_tok) || ' EL'", "'+58 ' || substr(v_tel, 2, 3) || '-' || substr(v_tel, 5)", "'V' || v_doc || '7'", 'v_cuenta', "'natural'", 'v_b')}
  ${motivosPar}
  IF v_m IS DISTINCT FROM ARRAY['documento','nombre','telefono'] THEN RAISE EXCEPTION 'motivos inesperados: %', v_m; END IF;
  SELECT count(*) INTO v_n FROM public.v_clientes_posibles_duplicados WHERE cliente_a_id IN (v_cli, v_cli2) AND cliente_b_id IN (v_cli, v_cli2);
  IF v_n <> 1 THEN RAISE EXCEPTION 'la pareja salió % veces (debe salir 1)', v_n; END IF;`)

await prueba('F7-3', 'duplicados: los marcados al crearse aparecen como "marcado"', `
  ${alta("'OP113 F7 orig ' || v_tok")}
  v_cli2 := v_cli;
  INSERT INTO public.clientes (nombre, vendedor_id, cuenta_id, activo, posible_duplicado_de) VALUES ('OP113 F7 otro ' || v_tok || 'x', v_a, v_cuenta, true, v_cli2) RETURNING id INTO v_cli;
  ${motivosPar}
  IF v_m IS DISTINCT FROM ARRAY['marcado'] THEN RAISE EXCEPTION 'motivos inesperados: %', v_m; END IF;`)

await prueba('F7-4', 'duplicados: NO cuentan teléfono de relleno, teléfono de trabajador, personal de la empresa ni clientes de otra empresa', `
  ${alta("'OP113 F7 a ' || v_tok", "'+584000000000'")}
  v_cli2 := v_cli;
  ${alta("'OP113 F7 b ' || v_tok || 'q'", "'04000000000'")}
  ${motivosPar}
  IF v_m IS NOT NULL THEN RAISE EXCEPTION 'avisó por teléfono de relleno: %', v_m; END IF;
  ${alta("'OP113 F7 Trabajador ' || v_tok", 'v_tel', 'NULL', 'v_cuenta', "'personal'")}
  ${alta("'OP113 F7 c ' || v_tok || 'w'", 'v_tel')}
  v_cli2 := v_cli;
  ${alta("'OP113 F7 d ' || v_tok || 'z'", 'v_tel')}
  ${motivosPar}
  IF v_m IS NOT NULL THEN RAISE EXCEPTION 'avisó por teléfono de trabajador: %', v_m; END IF;
  SELECT count(*) INTO v_n FROM public.v_clientes_posibles_duplicados WHERE cliente_a_nombre LIKE 'OP113 F7 Trabajador%' OR cliente_b_nombre LIKE 'OP113 F7 Trabajador%';
  IF v_n > 0 THEN RAISE EXCEPTION 'el personal de la empresa salió como duplicado'; END IF;
  v_tel := '0416' || substr(v_tel, 5);
  ${alta("'OP113 F7 e ' || v_tok", 'v_tel')}
  v_cli2 := v_cli;
  ${alta("'OP113 F7 f ' || v_tok || 'y'", 'v_tel', 'NULL', 'v_otra')}
  SELECT count(*) INTO v_n FROM public.v_clientes_posibles_duplicados WHERE cliente_a_id IN (v_cli, v_cli2) OR cliente_b_id IN (v_cli, v_cli2);
  IF v_n > 0 THEN RAISE EXCEPTION 'emparejó clientes de dos empresas'; END IF;`)

await prueba('F7-5', 'datos a corregir: tipo cruzado (persona con J, empresa con V) y teléfono de trabajador; los correctos no salen', `
  ${alta("'OP113 F7 Persona J ' || v_tok", 'NULL', "'J-' || v_doc || '-1'", 'v_cuenta', "'natural'")}
  IF NOT EXISTS (SELECT 1 FROM public.v_clientes_datos_a_corregir WHERE cliente_id = v_cli AND problema = 'tipo_cruzado' AND detalle LIKE '%empieza con J (de empresa)%') THEN RAISE EXCEPTION 'no listó persona con J'; END IF;
  ${alta("'OP113 F7 Empresa V ' || v_tok", 'NULL', "'V' || v_doc", 'v_cuenta', "'juridico'")}
  IF NOT EXISTS (SELECT 1 FROM public.v_clientes_datos_a_corregir WHERE cliente_id = v_cli AND problema = 'tipo_cruzado') THEN RAISE EXCEPTION 'no listó empresa con V'; END IF;
  ${alta("'OP113 F7 Empresa G ' || v_tok", 'NULL', "'G-' || v_doc || '-0'", 'v_cuenta', "'juridico'")}
  IF EXISTS (SELECT 1 FROM public.v_clientes_datos_a_corregir WHERE cliente_id = v_cli) THEN RAISE EXCEPTION 'listó una empresa con G (correcta)'; END IF;
  ${alta("'OP113 F7 Trabajador ' || v_tok", 'v_tel', 'NULL', 'v_cuenta', "'personal'")}
  ${alta("'OP113 F7 cliente con tel de trabajador ' || v_tok", "'+58' || substr(v_tel, 2)")}
  IF NOT EXISTS (SELECT 1 FROM public.v_clientes_datos_a_corregir WHERE cliente_id = v_cli AND problema = 'telefono_trabajador' AND detalle LIKE '%OP113 F7 Trabajador%') THEN RAISE EXCEPTION 'no listó el teléfono de trabajador'; END IF;
  IF EXISTS (SELECT 1 FROM public.v_clientes_datos_a_corregir WHERE cliente_nombre LIKE 'OP113 F7 Trabajador%') THEN RAISE EXCEPTION 'listó al propio trabajador'; END IF;`)

await prueba('F7-6', 'permisos reales: el servidor puede leer los listados; el navegador no', `
  SET LOCAL ROLE service_role;
  PERFORM count(*) FROM public.v_comisiones_distintas_dueno;
  PERFORM count(*) FROM public.v_clientes_posibles_duplicados;
  PERFORM count(*) FROM public.v_clientes_datos_a_corregir;
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  FOREACH v_t IN ARRAY ARRAY['v_comisiones_distintas_dueno','v_clientes_posibles_duplicados','v_clientes_datos_a_corregir'] LOOP
    v_ok := false;
    BEGIN EXECUTE format('SELECT count(*) FROM public.%I', v_t); EXCEPTION WHEN insufficient_privilege THEN v_ok := true; END;
    IF NOT v_ok THEN RESET ROLE; RAISE EXCEPTION 'el navegador pudo leer %', v_t; END IF;
  END LOOP;
  RESET ROLE;`)

const fallas = resultados.filter(x => !x).length
console.log(`\n${resultados.length - fallas}/${resultados.length} pruebas OK`)
if (fallas) process.exit(1)
