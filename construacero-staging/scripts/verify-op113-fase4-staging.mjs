// scripts/verify-op113-fase4-staging.mjs — Contratos SQL de OP-2026-113 Fase 4 (RIF normalizado) contra STAGING.
// Cada prueba corre dentro de una transacción que termina en ROLLBACK: no deja datos.
// Uso: node scripts/verify-op113-fase4-staging.mjs
import { sqlStaging } from './op113-sql-staging.mjs'

const resultados = []
async function prueba(codigo, descripcion, cuerpo) {
  const sql = `
BEGIN;
DO $op113$
DECLARE v_cuenta UUID; v_otra UUID; v_vend UUID; v_cli UUID; v_cli2 UUID; v_ok BOOLEAN; v_rif TEXT; r RECORD;
BEGIN
  SELECT cuenta_id, vendedor_id INTO v_cuenta, v_vend FROM public.clientes WHERE vendedor_id IS NOT NULL LIMIT 1;
  SELECT cuenta_id INTO v_otra FROM public.clientes WHERE cuenta_id <> v_cuenta LIMIT 1;
  v_rif := 'J-' || (90000000 + floor(random() * 999999))::int::text || '-7';   -- RIF que no existe
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  ${cuerpo}
END $op113$;
ROLLBACK;`
  try { await sqlStaging(sql, true); resultados.push(true); console.log(`OK    ${codigo} — ${descripcion}`) }
  catch (e) { resultados.push(false); console.log(`FALLA ${codigo} — ${descripcion}\n      ${e.message.slice(0, 500)}`) }
}
const alta = (nombre, rif, cuenta = 'v_cuenta', activo = 'true') =>
  `INSERT INTO public.clientes (nombre, rif_cedula, vendedor_id, cuenta_id, activo) VALUES ('${nombre}', ${rif}, v_vend, ${cuenta}, ${activo}) RETURNING id INTO v_cli;`
const rechaza = (sentencia, que) => `
  v_ok := false;
  BEGIN ${sentencia} EXCEPTION WHEN unique_violation THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION 'la base aceptó %', ${`'${que}'`}; END IF;`

await prueba('F4-1', 'normaliza: "j.9xxxxxxx 7" se guarda como "J9xxxxxxx7"', `
  ${alta('OP113 F4-1', "lower(replace(replace(v_rif, '-', '.'), '.7', ' 7'))")}
  SELECT rif_normalizado INTO v_rif FROM public.clientes WHERE id = v_cli;
  IF v_rif !~ '^J[0-9]{8}7$' THEN RAISE EXCEPTION 'normalizado inesperado: %', v_rif; END IF;`)

await prueba('F4-2', 'mismo RIF escrito distinto (J-…-7, j…7, J.….7) → el 2.º y el 3.º son rechazados', `
  ${alta('OP113 F4-2a', 'v_rif')}
  ${rechaza(alta('OP113 F4-2b', "lower(replace(v_rif, '-', ''))"), 'j…7 sin guiones')}
  ${rechaza(alta('OP113 F4-2c', "replace(v_rif, '-', '.')"), 'J.….7 con puntos')}`)

await prueba('F4-3', 'también bloquea si el cliente existente está inactivo', `
  ${alta('OP113 F4-3a', 'v_rif', 'v_cuenta', 'false')}
  ${rechaza(alta('OP113 F4-3b', "replace(v_rif, '-', '')"), 'RIF de un cliente inactivo')}`)

await prueba('F4-4', 'otra empresa sí puede tener el mismo RIF (separación entre empresas)', `
  ${alta('OP113 F4-4a', 'v_rif')}
  ${alta('OP113 F4-4b', 'v_rif', 'v_otra')}`)

await prueba('F4-5', 'clientes sin RIF no chocan entre sí', `
  ${alta('OP113 F4-5a', 'NULL')}
  ${alta('OP113 F4-5b', "''")}
  ${alta('OP113 F4-5c', "' - '")}`)

await prueba('F4-6', 'editar el propio cliente cambiando solo el formato del RIF no da falsa alarma', `
  ${alta('OP113 F4-6', 'v_rif')}
  UPDATE public.clientes SET rif_cedula = lower(replace(v_rif, '-', '')) WHERE id = v_cli;`)

await prueba('F4-7', 'cambiar el RIF de un cliente al de otro existente es rechazado', `
  ${alta('OP113 F4-7a', 'v_rif')}
  ${alta('OP113 F4-7b', "'V-' || (80000000 + floor(random() * 999999))::int::text")}
  ${rechaza(`UPDATE public.clientes SET rif_cedula = replace(v_rif, '-', ' ') WHERE id = v_cli;`, 'cambio a RIF ajeno')}`)

await prueba('F4-8', 'una restauración que trae un rif_normalizado equivocado se recalcula sola', `
  INSERT INTO public.clientes (nombre, rif_cedula, rif_normalizado, vendedor_id, cuenta_id, activo)
    VALUES ('OP113 F4-8', v_rif, 'BASURA', v_vend, v_cuenta, true) RETURNING id INTO v_cli;
  IF (SELECT rif_normalizado FROM public.clientes WHERE id = v_cli) = 'BASURA' THEN RAISE EXCEPTION 'no recalculó'; END IF;`)

await prueba('F4-9', 'permisos reales: el servidor (service_role) y el navegador (authenticated) pueden usar el disparador', `
  PERFORM set_config('request.headers', '{}', true);
  SET LOCAL ROLE service_role;
  ${alta('OP113 F4-9', 'v_rif')}
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  v_ok := public.op113_normalizar_rif('j-1.2') = 'J12';
  RESET ROLE;
  IF NOT v_ok THEN RAISE EXCEPTION 'authenticated no pudo normalizar'; END IF;`)

const fallas = resultados.filter(x => !x).length
console.log(`\n${resultados.length - fallas}/${resultados.length} pruebas OK`)
if (fallas) process.exit(1)
