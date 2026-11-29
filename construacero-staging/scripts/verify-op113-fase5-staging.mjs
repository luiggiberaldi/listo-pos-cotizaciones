// scripts/verify-op113-fase5-staging.mjs — Contratos SQL de OP-2026-113 Fase 5 (clientes parecidos) contra STAGING.
// Cada prueba corre dentro de una transacción que termina en ROLLBACK: no deja datos.
// Uso: node scripts/verify-op113-fase5-staging.mjs
import { sqlStaging } from './op113-sql-staging.mjs'

const resultados = []
async function prueba(codigo, descripcion, cuerpo) {
  const sql = `
BEGIN;
DO $op113$
DECLARE v_cuenta UUID; v_otra UUID; v_vend UUID; v_cli UUID; v_cli2 UUID; v_tok TEXT; v_tel TEXT; v_doc TEXT; v_ok BOOLEAN; v_n INT; v_m TEXT[];
BEGIN
  SELECT cuenta_id, vendedor_id INTO v_cuenta, v_vend FROM public.clientes WHERE vendedor_id IS NOT NULL LIMIT 1;
  SELECT cuenta_id INTO v_otra FROM public.clientes WHERE cuenta_id <> v_cuenta LIMIT 1;
  v_tok := 'zq' || substr(md5(random()::text), 1, 8);                       -- palabra única para el nombre
  v_tel := '0414' || lpad((floor(random() * 8999999) + 1000000)::int::text, 7, '0');
  v_doc := (floor(random() * 8999999) + 11000000)::int::text;              -- 8 dígitos, no empieza por 0
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM set_config('app.skip_audit_triggers', '1', true);
  ${cuerpo}
END $op113$;
ROLLBACK;`
  try { await sqlStaging(sql, true); resultados.push(true); console.log(`OK    ${codigo} — ${descripcion}`) }
  catch (e) { resultados.push(false); console.log(`FALLA ${codigo} — ${descripcion}\n      ${e.message.slice(0, 500)}`) }
}
const alta = (nombre, tel = 'NULL', rif = 'NULL', cuenta = 'v_cuenta', tipo = "'juridico'") =>
  `INSERT INTO public.clientes (nombre, telefono, rif_cedula, vendedor_id, cuenta_id, activo, tipo_cliente) VALUES (${nombre}, ${tel}, ${rif}, v_vend, ${cuenta}, true, ${tipo}) RETURNING id INTO v_cli;`
const motivosDe = (nombre, tel, rif, excluir = 'NULL') =>
  `SELECT motivos INTO v_m FROM public.buscar_clientes_parecidos(v_cuenta, ${nombre}, ${tel}, ${rif}, ${excluir}) WHERE cliente_id = v_cli;`

await prueba('F5-1', 'nombre: "Ferretería El <x>, C.A." se parece a "FERRETERIA <X> EL" (tildes, mayúsculas, C.A. y orden)', `
  ${alta("'Ferretería El ' || v_tok || ', C.A.'")}
  ${motivosDe("'FERRETERIA ' || upper(v_tok) || ' EL'", 'NULL', 'NULL')}
  IF v_m IS NULL OR NOT 'nombre' = ANY(v_m) THEN RAISE EXCEPTION 'no detectó por nombre: %', v_m; END IF;`)

await prueba('F5-2', 'teléfono: "0414…" se parece a "+58 414-…" (solo dígitos, últimos 10)', `
  ${alta("'OP113 F5 tel ' || v_tok", 'v_tel')}
  ${motivosDe("'Otro nombre'", "'+58 ' || substr(v_tel, 2, 3) || '-' || substr(v_tel, 5)", 'NULL')}
  IF v_m IS NULL OR NOT 'telefono' = ANY(v_m) THEN RAISE EXCEPTION 'no detectó por teléfono: %', v_m; END IF;`)

await prueba('F5-3', 'documento: la cédula V-<n> se parece al RIF V-<n>-9 de la misma persona (y al revés)', `
  ${alta("'OP113 F5 doc ' || v_tok", 'NULL', "'V-' || v_doc", 'v_cuenta', "'natural'")}
  ${motivosDe("'Otro'", 'NULL', "'V-' || v_doc || '-9'")}
  IF v_m IS NULL OR NOT 'documento' = ANY(v_m) THEN RAISE EXCEPTION 'no detectó cédula vs RIF: %', v_m; END IF;
  DELETE FROM public.clientes WHERE id = v_cli;
  ${alta("'OP113 F5 doc2 ' || v_tok", 'NULL', "'V-' || v_doc || '-9'", 'v_cuenta', "'natural'")}
  ${motivosDe("'Otro'", 'NULL', "'V' || v_doc")}
  IF v_m IS NULL OR NOT 'documento' = ANY(v_m) THEN RAISE EXCEPTION 'no detectó RIF vs cédula: %', v_m; END IF;`)

await prueba('F5-4', 'valores de relleno NO avisan: teléfono +584000000000, teléfono 0414 0000000 y documento V00000000', `
  SELECT count(*) INTO v_n FROM public.buscar_clientes_parecidos(v_cuenta, 'zz' || v_tok, '+584000000000', NULL);
  IF v_n > 0 THEN RAISE EXCEPTION 'avisó por teléfono de relleno (% coincidencias)', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.buscar_clientes_parecidos(v_cuenta, 'zz' || v_tok, '04140000000', NULL);
  IF v_n > 0 THEN RAISE EXCEPTION 'avisó por teléfono 0000000 (% coincidencias)', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.buscar_clientes_parecidos(v_cuenta, 'zz' || v_tok, NULL, 'V-00000000');
  IF v_n > 0 THEN RAISE EXCEPTION 'avisó por documento de relleno (% coincidencias)', v_n; END IF;`)

await prueba('F5-5', 'editar el propio cliente no avisa contra sí mismo', `
  ${alta("'OP113 F5 propio ' || v_tok", 'v_tel')}
  SELECT count(*) INTO v_n FROM public.buscar_clientes_parecidos(v_cuenta, 'OP113 F5 propio ' || v_tok, v_tel, NULL, v_cli);
  IF v_n > 0 THEN RAISE EXCEPTION 'se avisó contra sí mismo'; END IF;`)

await prueba('F5-6', 'un cliente de otra empresa no genera avisos; "personal de la empresa" no cuenta como duplicado (solo como teléfono de trabajador)', `
  ${alta("'OP113 F5 ajeno ' || v_tok", 'v_tel', 'NULL', 'v_otra')}
  SELECT count(*) INTO v_n FROM public.buscar_clientes_parecidos(v_cuenta, 'nada', v_tel, NULL);
  IF v_n > 0 THEN RAISE EXCEPTION 'avisó por cliente de otra empresa (%)', v_n; END IF;
  ${alta("'OP113 F5 empleado ' || v_tok", 'v_tel', 'NULL', 'v_cuenta', "'personal'")}
  SELECT count(*) INTO v_n FROM public.buscar_clientes_parecidos(v_cuenta, 'OP113 F5 empleado ' || v_tok, v_tel, NULL) WHERE NOT ('telefono_trabajador' = ANY(motivos));
  IF v_n > 0 THEN RAISE EXCEPTION 'el personal de la empresa contó como duplicado (%)', v_n; END IF;`)

await prueba('F5-7', 'orden: primero coincidencias por documento, luego teléfono, luego nombre; con varios motivos juntos', `
  ${alta("'OP113 F5 nom ' || v_tok")}
  ${alta("'OP113 F5 otro'", 'v_tel')}
  ${alta("'OP113 F5 docu'", 'NULL', "'V-' || v_doc", 'v_cuenta', "'natural'")}
  SELECT array_agg(m ORDER BY ord) INTO v_m FROM (
    SELECT row_number() OVER () ord, motivos[1] m FROM public.buscar_clientes_parecidos(v_cuenta, 'op113 f5 nom ' || v_tok, v_tel, 'V' || v_doc || '1')) z;
  IF v_m[1:3] IS DISTINCT FROM ARRAY['documento','telefono','nombre'] THEN RAISE EXCEPTION 'orden inesperado: %', v_m; END IF;`)

await prueba('F5-8', 'si se borra el cliente original, la marca posible_duplicado_de del nuevo se vacía sola', `
  ${alta("'OP113 F5 orig ' || v_tok")}
  v_cli2 := v_cli;
  INSERT INTO public.clientes (nombre, vendedor_id, cuenta_id, activo, posible_duplicado_de) VALUES ('OP113 F5 copia', v_vend, v_cuenta, true, v_cli2) RETURNING id INTO v_cli;
  DELETE FROM public.clientes WHERE id = v_cli2;
  IF (SELECT posible_duplicado_de FROM public.clientes WHERE id = v_cli) IS NOT NULL THEN RAISE EXCEPTION 'la marca quedó apuntando a un cliente borrado'; END IF;`)

await prueba('F5-9', 'permisos reales: el servidor puede buscar; el navegador no puede buscar ni leer la lista de relleno', `
  SET LOCAL ROLE service_role;
  SELECT count(*) INTO v_n FROM public.buscar_clientes_parecidos(v_cuenta, 'x', NULL, NULL);
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  v_ok := false;
  BEGIN PERFORM * FROM public.buscar_clientes_parecidos(v_cuenta, 'x', NULL, NULL); EXCEPTION WHEN insufficient_privilege THEN v_ok := true; END;
  IF NOT v_ok THEN RESET ROLE; RAISE EXCEPTION 'el navegador pudo buscar parecidos'; END IF;
  v_ok := false;
  BEGIN PERFORM * FROM public.clientes_valores_relleno; EXCEPTION WHEN insufficient_privilege THEN v_ok := true; END;
  RESET ROLE;
  IF NOT v_ok THEN RAISE EXCEPTION 'el navegador pudo leer la lista de relleno'; END IF;`)

await prueba('F5-10', 'la lista de relleno tiene cámara de auditoría', `
  PERFORM set_config('app.skip_audit_triggers', '0', true);
  INSERT INTO public.clientes_valores_relleno (tipo, valor, nota) VALUES ('telefono', '4249999999', 'prueba OP113');
  IF NOT EXISTS (SELECT 1 FROM public.auditoria_cambios WHERE tabla = 'clientes_valores_relleno' AND tipo = 'INSERT' AND ts > now() - interval '1 minute') THEN
    RAISE EXCEPTION 'la cámara no grabó el alta en la lista de relleno'; END IF;`)

await prueba('F5-11', 'teléfono de un trabajador: avisa "teléfono de un trabajador" y NO cuenta como duplicado de los clientes que ya lo tienen', `
  ${alta("'OP113 F5 Trabajador ' || v_tok", 'v_tel', 'NULL', 'v_cuenta', "'personal'")}
  v_cli2 := v_cli;
  ${alta("'OP113 F5 cliente con tel de trabajador'", 'v_tel')}
  SELECT array_agg(m ORDER BY m) INTO v_m FROM (SELECT unnest(motivos) m FROM public.buscar_clientes_parecidos(v_cuenta, 'Cliente nuevo', '+58' || substr(v_tel, 2), NULL)) z;
  IF v_m IS DISTINCT FROM ARRAY['telefono_trabajador'] THEN RAISE EXCEPTION 'motivos inesperados: %', v_m; END IF;
  IF (SELECT cliente_id FROM public.buscar_clientes_parecidos(v_cuenta, 'Cliente nuevo', v_tel, NULL) LIMIT 1) IS DISTINCT FROM v_cli2 THEN RAISE EXCEPTION 'no señaló al trabajador'; END IF;`)

const fallas = resultados.filter(x => !x).length
console.log(`\n${resultados.length - fallas}/${resultados.length} pruebas OK`)
if (fallas) process.exit(1)
