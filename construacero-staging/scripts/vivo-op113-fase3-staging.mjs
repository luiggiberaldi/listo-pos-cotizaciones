// scripts/vivo-op113-fase3-staging.mjs — Prueba EN VIVO de OP-2026-113 Fase 3 (reasignación atómica) contra STAGING.
// 1) Crea un cliente de prueba del "Vendedor E2E Designado" (A) y le presta 2 despachos SIN comisiones de la
//    empresa de prueba, sembrando: D1 comisión de A $10; D2 reparto de sábado (A $6 + guardia G $4).
// 2) Por el servidor: vista previa, reasignación como jefe a otro vendedor (B) pasando comisiones,
//    intentos prohibidos (vendedor, motivo corto).
// 3) Revisa la base y deja todo como estaba (borra comisiones sembradas, devuelve los despachos, borra el cliente).
// Uso (desde construacero-staging): node scripts/vivo-op113-fase3-staging.mjs
import { abrirSesionStaging } from './staging-sesion-claude.mjs'
import { sqlStaging } from './op113-sql-staging.mjs'

const s = await abrirSesionStaging()
const A = await s.sesionOperador('Vendedor E2E Designado', 'vendedor', '4821')
const jefe = await s.sesionOperador('Jefe E2E Staging', 'jefe', '482160')
const cuenta = s.cuentaId

const resultados = []
const anotar = (c, ok, det) => { resultados.push(ok); console.log(`${ok ? 'OK   ' : 'FALLA'} ${c} — ${det}`) }
const q = (sql, w = false) => sqlStaging(sql, w)

const [{ suma: sumaAntes }] = await q(`select round(sum(totalcomision),2)::text suma from comisiones`)
const otros = await q(`select id from usuarios where cuenta_id = '${cuenta}' and activo and rol = 'vendedor' and id <> '${A.id}' order by id limit 2`)
if (otros.length < 2) throw new Error('Se necesitan 2 vendedores más en la empresa de prueba')
const B = otros[0].id, G = otros[1].id
const desp = await q(`select id, cliente_id, cotizacion_id from notas_despacho d where cuenta_id = '${cuenta}'
  and not exists (select 1 from comisiones k where k.despachoid = d.id) order by creado_en desc limit 2`)
if (desp.length < 2) throw new Error('No hay 2 despachos sin comisiones en la empresa de prueba')

let clienteId = null
try {
  const c = await s.api('/api/clientes/crear', 'POST', { nombre: `OP113 VIVO F3 ${Date.now()}`, vendedor_id: A.id }, jefe.token)
  clienteId = c.d?.id
  if (!clienteId) throw new Error(`No se creó el cliente de prueba (HTTP ${c.status})`)

  await q(`
    select set_config('app.restaurando_respaldo', 'on', true);
    update notas_despacho set cliente_id = '${clienteId}' where id in ('${desp[0].id}', '${desp[1].id}');
    insert into comisiones (despachoid, vendedorid, cuentaid, cotizacionid, totalcomision, estado, montopagado, calculo_evidencia) values
      ('${desp[0].id}', '${A.id}', '${cuenta}', '${desp[0].cotizacion_id}', 10, 'generada', 0, '{"op113_prueba": true}'),
      ('${desp[1].id}', '${A.id}', '${cuenta}', '${desp[1].cotizacion_id}', 6, 'generada', 0, '{"op113_prueba": true, "split_designado": true, "split_designado_id": "${G}"}'),
      ('${desp[1].id}', '${G}', '${cuenta}', '${desp[1].cotizacion_id}', 4, 'generada', 0, '{"op113_prueba": true, "split_designado": true, "split_designado_id": "${G}"}');`, true)

  const pv = await s.api(`/api/clientes/reasignar/preview?clienteId=${clienteId}&nuevoVendedorId=${B}`, 'GET', null, jefe.token)
  anotar('L1', pv.status === 200 && pv.d.movibles === 1 + 1 && Number(pv.d.monto_movible) === 16 && pv.d.no_movibles === 0,
    `vista previa: ${pv.d?.movibles} comisiones movibles por $${pv.d?.monto_movible} (esperado 2 por $16; la del vendedor de guardia no cuenta porque no es del dueño)`)

  const v1 = await s.api('/api/clientes/reasignar', 'POST', { clienteId, nuevoVendedorId: B, motivo: 'Intento de vendedor OP113', moverComisiones: true }, A.token)
  anotar('L2', v1.status === 403, `un vendedor intenta reasignar → HTTP ${v1.status} (esperado 403)`)

  const v2 = await s.api('/api/clientes/reasignar', 'POST', { clienteId, nuevoVendedorId: B, motivo: 'corto', moverComisiones: true }, jefe.token)
  anotar('L3', v2.status === 400, `motivo de 5 letras → HTTP ${v2.status} (esperado 400)`)

  const r = await s.api('/api/clientes/reasignar', 'POST', { clienteId, nuevoVendedorId: B, motivo: 'Cliente mal asignado, prueba en vivo OP113', moverComisiones: true }, jefe.token)
  anotar('L4', r.status === 200 && r.d.comisiones_movidas?.length === 2 && Number(r.d.monto_movido) === 16,
    `jefe reasigna pasando comisiones → HTTP ${r.status}, ${r.d?.comisiones_movidas?.length} movidas por $${r.d?.monto_movido}`)

  const filas = await q(`select vendedorid, totalcomision::text t from comisiones where despachoid in ('${desp[0].id}','${desp[1].id}') order by totalcomision desc`)
  const de = (monto) => filas.find(f => Number(f.t) === monto)?.vendedorid
  anotar('L5', de(10) === B && de(6) === B, 'las comisiones del dueño anterior ($10 y $6) quedaron a nombre del nuevo dueño')
  anotar('L6', de(4) === G, 'la comisión del vendedor de guardia ($4) NO se movió')

  const [cli] = await q(`select vendedor_id, ultima_reasig_motivo, dueno_original_id from clientes where id = '${clienteId}'`)
  anotar('L7', cli.vendedor_id === B && cli.ultima_reasig_motivo?.startsWith('Cliente mal asignado') && cli.dueno_original_id === A.id,
    'cliente con nuevo dueño y motivo guardado; el dueño original sigue siendo el vendedor que lo tenía')

  const [h] = await q(`select count(*)::int n from reasignaciones_clientes where cliente_id = '${clienteId}' and motivo like 'Cliente mal asignado%'`)
  const [au] = await q(`select count(*)::int n from auditoria where accion = 'REASIGNAR_CLIENTE' and entidad_id::text = '${clienteId}' and (meta->>'monto_movido')::numeric = 16`)
  anotar('L8', h.n === 1 && au.n === 1, `historial (${h.n}) y bitácora con el monto movido (${au.n})`)

  const [{ suma: sumaDurante }] = await q(`select round(sum(totalcomision),2)::text suma from comisiones where not coalesce(calculo_evidencia ? 'op113_prueba', false)`)
  anotar('L9', sumaDurante === sumaAntes, `la suma de las comisiones reales no cambió ($${sumaDurante})`)
} finally {
  await q(`
    select set_config('app.restaurando_respaldo', 'on', true);
    delete from comision_liberaciones where comision_id in (select id from comisiones where calculo_evidencia ? 'op113_prueba');
    delete from comisiones where calculo_evidencia ? 'op113_prueba';
    update notas_despacho set cliente_id = '${desp[0].cliente_id}' where id = '${desp[0].id}';
    update notas_despacho set cliente_id = '${desp[1].cliente_id}' where id = '${desp[1].id}';
    ${clienteId ? `delete from reasignaciones_clientes where cliente_id = '${clienteId}'; delete from clientes where id = '${clienteId}';` : ''}`, true)
  const [{ suma: sumaDespues }] = await q(`select round(sum(totalcomision),2)::text suma from comisiones`)
  const [{ n }] = await q(`select count(*)::int n from clientes where nombre like 'OP113 VIVO%'`)
  const [{ ok }] = await q(`select bool_and(d.cliente_id is not distinct from x.c) ok from (values ('${desp[0].id}'::uuid, ${desp[0].cliente_id ? `'${desp[0].cliente_id}'::uuid` : 'null::uuid'}), ('${desp[1].id}'::uuid, ${desp[1].cliente_id ? `'${desp[1].cliente_id}'::uuid` : 'null::uuid'})) x(id, c) join notas_despacho d on d.id = x.id`)
  console.log(`Limpieza: ${n} clientes de prueba restantes · despachos devueltos: ${ok ? 'sí' : 'NO'} · suma comisiones $${sumaAntes} → $${sumaDespues}`)
  if (n !== 0 || !ok || sumaDespues !== sumaAntes) { console.log('FALLA limpieza incompleta'); process.exitCode = 1 }
}
const fallas = resultados.filter(x => !x).length
console.log(`\n${resultados.length - fallas}/${resultados.length} comprobaciones en vivo OK`)
if (fallas) process.exitCode = 1
