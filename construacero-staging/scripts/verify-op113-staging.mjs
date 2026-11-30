// scripts/verify-op113-staging.mjs — Contratos SQL de OP-2026-113 contra STAGING (arnés A2).
// Cada prueba corre dentro de una transacción que termina en ROLLBACK: no deja datos.
// Uso: node scripts/verify-op113-staging.mjs
import { sqlStaging } from './op113-sql-staging.mjs'

const resultados = []
async function prueba(codigo, descripcion, cuerpoPlpgsql) {
  const sql = `
BEGIN;
DO $op113$
DECLARE
  v_cuenta UUID; v_vend UUID; v_vend2 UUID; v_op UUID; v_cli UUID; v_ok BOOLEAN; r RECORD;
BEGIN
  SELECT c.cuenta_id, c.vendedor_id INTO v_cuenta, v_vend
    FROM public.clientes c WHERE c.vendedor_id IS NOT NULL AND c.cuenta_id IS NOT NULL LIMIT 1;
  SELECT u.id INTO v_vend2 FROM public.usuarios u WHERE u.id <> v_vend AND u.activo LIMIT 1;
  v_op := v_vend2;
  ${cuerpoPlpgsql}
END $op113$;
ROLLBACK;`
  try {
    await sqlStaging(sql, true)
    resultados.push({ codigo, ok: true }); console.log(`OK    ${codigo} — ${descripcion}`)
  } catch (e) {
    resultados.push({ codigo, ok: false }); console.log(`FALLA ${codigo} — ${descripcion}\n      ${e.message.slice(0, 400)}`)
  }
}

const simularServidor = (op = 'v_op') => `
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM set_config('request.headers', json_build_object('x-operator-id', ${op}::text, 'x-operator-nombre', 'Operador OP113')::text, true);`

// ── Fase 1 ──────────────────────────────────────────────────────────────────
await prueba('F1-1', 'crear desde el servidor guarda creado_por (de la cabecera) y dueño original "registro"', `
  ${simularServidor()}
  INSERT INTO public.clientes (nombre, vendedor_id, cuenta_id, activo) VALUES ('OP113 prueba F1-1', v_vend, v_cuenta, true) RETURNING id INTO v_cli;
  SELECT * INTO r FROM public.clientes WHERE id = v_cli;
  IF r.creado_por IS DISTINCT FROM v_op THEN RAISE EXCEPTION 'creado_por=% esperado=%', r.creado_por, v_op; END IF;
  IF r.creado_por_nombre IS DISTINCT FROM 'Operador OP113' THEN RAISE EXCEPTION 'creado_por_nombre=%', r.creado_por_nombre; END IF;
  IF r.dueno_original_id IS DISTINCT FROM v_vend OR r.dueno_original_fuente <> 'registro' THEN RAISE EXCEPTION 'dueno_original mal: % %', r.dueno_original_id, r.dueno_original_fuente; END IF;`)

await prueba('F1-2', 'el creado_por que manda el servidor tiene prioridad sobre la cabecera', `
  ${simularServidor()}
  INSERT INTO public.clientes (nombre, vendedor_id, cuenta_id, activo, creado_por, creado_por_nombre)
    VALUES ('OP113 prueba F1-2', v_vend, v_cuenta, true, v_vend, 'Explicito') RETURNING id INTO v_cli;
  SELECT * INTO r FROM public.clientes WHERE id = v_cli;
  IF r.creado_por IS DISTINCT FROM v_vend OR r.creado_por_nombre <> 'Explicito' THEN RAISE EXCEPTION 'no respetó el explícito'; END IF;`)

await prueba('F1-3', 'no se puede declarar un dueño original falso al crear', `
  ${simularServidor()}
  INSERT INTO public.clientes (nombre, vendedor_id, cuenta_id, activo, dueno_original_id, dueno_original_fuente)
    VALUES ('OP113 prueba F1-3', v_vend, v_cuenta, true, v_vend2, 'inferido') RETURNING id INTO v_cli;
  SELECT * INTO r FROM public.clientes WHERE id = v_cli;
  IF r.dueno_original_id IS DISTINCT FROM v_vend OR r.dueno_original_fuente <> 'registro' THEN RAISE EXCEPTION 'aceptó dueño original falso'; END IF;`)

await prueba('F1-4', 'editar creado_por o dueño original es rechazado', `
  ${simularServidor()}
  INSERT INTO public.clientes (nombre, vendedor_id, cuenta_id, activo) VALUES ('OP113 prueba F1-4', v_vend, v_cuenta, true) RETURNING id INTO v_cli;
  v_ok := false;
  BEGIN UPDATE public.clientes SET creado_por = v_vend WHERE id = v_cli;
  EXCEPTION WHEN check_violation THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION 'permitió editar creado_por'; END IF;
  v_ok := false;
  BEGIN UPDATE public.clientes SET dueno_original_id = v_vend2 WHERE id = v_cli;
  EXCEPTION WHEN check_violation THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION 'permitió editar dueno_original_id'; END IF;`)

await prueba('F1-5', 'reasignar (cambiar vendedor_id) y editar otros campos sigue funcionando y no toca el dueño original', `
  ${simularServidor()}
  INSERT INTO public.clientes (nombre, vendedor_id, cuenta_id, activo) VALUES ('OP113 prueba F1-5', v_vend, v_cuenta, true) RETURNING id INTO v_cli;
  UPDATE public.clientes SET vendedor_id = v_vend2, telefono = '0000' WHERE id = v_cli;
  SELECT * INTO r FROM public.clientes WHERE id = v_cli;
  IF r.vendedor_id IS DISTINCT FROM v_vend2 OR r.dueno_original_id IS DISTINCT FROM v_vend THEN RAISE EXCEPTION 'reasignación alteró dueño original'; END IF;`)

await prueba('F1-6', 'una restauración de respaldo (x-audit-skip=1) sí puede escribir esas columnas', `
  ${simularServidor()}
  INSERT INTO public.clientes (nombre, vendedor_id, cuenta_id, activo) VALUES ('OP113 prueba F1-6', v_vend, v_cuenta, true) RETURNING id INTO v_cli;
  PERFORM set_config('request.headers', '{"x-audit-skip":"1"}', true);
  UPDATE public.clientes SET dueno_original_id = v_vend2, dueno_original_fuente = 'inferido' WHERE id = v_cli;
  SELECT * INTO r FROM public.clientes WHERE id = v_cli;
  IF r.dueno_original_id IS DISTINCT FROM v_vend2 THEN RAISE EXCEPTION 'restauración bloqueada'; END IF;`)

await prueba('F1-7', 'un alta desde el navegador (sin service_role) no puede declarar creado_por', `
  PERFORM set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  PERFORM set_config('request.headers', json_build_object('x-operator-id', v_op::text)::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    INSERT INTO public.clientes (nombre, vendedor_id, cuenta_id, activo, creado_por) VALUES ('OP113 prueba F1-7', v_vend, v_cuenta, true, v_vend) RETURNING id INTO v_cli;
  EXCEPTION WHEN insufficient_privilege THEN v_cli := NULL; -- la seguridad de la tabla ya lo impide: también vale
  END;
  RESET ROLE;
  IF v_cli IS NOT NULL THEN
    SELECT * INTO r FROM public.clientes WHERE id = v_cli;
    IF r.creado_por IS NOT NULL THEN RAISE EXCEPTION 'aceptó creado_por desde el navegador'; END IF;
  END IF;`)

await prueba('F1-8', 'la cámara de auditoría registra el alta del cliente', `
  ${simularServidor()}
  INSERT INTO public.clientes (nombre, vendedor_id, cuenta_id, activo) VALUES ('OP113 prueba F1-8', v_vend, v_cuenta, true) RETURNING id INTO v_cli;
  IF NOT EXISTS (SELECT 1 FROM public.auditoria_cambios WHERE tabla = 'clientes' AND registro_id = v_cli::text AND tipo = 'INSERT') THEN
    RAISE EXCEPTION 'la cámara no grabó el INSERT';
  END IF;`)

await prueba('F1-9', 'todos los clientes existentes tienen fuente de dueño original y ninguno tiene creado_por inventado', `
  IF EXISTS (SELECT 1 FROM public.clientes WHERE dueno_original_fuente IS NULL) THEN RAISE EXCEPTION 'hay clientes sin fuente'; END IF;
  IF EXISTS (SELECT 1 FROM public.clientes WHERE dueno_original_fuente = 'inferido' AND creado_por IS NOT NULL) THEN RAISE EXCEPTION 'creado_por inventado'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.auditoria_catalogo WHERE accion = 'CREAR_CLIENTE') THEN RAISE EXCEPTION 'falta CREAR_CLIENTE en catálogo'; END IF;`)

// Hallado en la prueba en vivo: las pruebas de arriba corren como administrador de la base y no ven
// problemas de permisos. Estas entran con el papel REAL del servidor y del navegador.
await prueba('F1-10', 'el servidor (papel service_role real) puede crear un cliente', `
  ${simularServidor()}
  SET LOCAL ROLE service_role;
  INSERT INTO public.clientes (nombre, vendedor_id, cuenta_id, activo) VALUES ('OP113 prueba F1-10', v_vend, v_cuenta, true) RETURNING id INTO v_cli;
  SELECT * INTO r FROM public.clientes WHERE id = v_cli;
  RESET ROLE;
  IF r.creado_por IS DISTINCT FROM v_op OR r.dueno_original_fuente <> 'registro' THEN RAISE EXCEPTION 'datos mal con service_role: % %', r.creado_por, r.dueno_original_fuente; END IF;`)

await prueba('F1-11', 'los disparadores no fallan por permisos con el papel del navegador (authenticated)', `
  SET LOCAL ROLE authenticated;
  v_ok := public.op113_es_restauracion() IS NOT NULL;
  RESET ROLE;
  IF NOT v_ok THEN RAISE EXCEPTION 'authenticated no puede ejecutar op113_es_restauracion'; END IF;`)

const fallas = resultados.filter(r => !r.ok).length
console.log(`\n${resultados.length - fallas}/${resultados.length} pruebas OK`)
if (fallas) process.exit(1)
