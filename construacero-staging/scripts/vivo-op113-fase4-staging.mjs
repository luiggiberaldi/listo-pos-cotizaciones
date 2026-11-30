// scripts/vivo-op113-fase4-staging.mjs — Prueba EN VIVO de OP-2026-113 Fase 4 (RIF normalizado) contra el servidor de STAGING.
// Crea un cliente de prueba, intenta duplicarlo escribiendo el RIF distinto, prueba el aviso del formulario y la
// edición del propio cliente, y borra todo al final. Uso (desde construacero-staging): node scripts/vivo-op113-fase4-staging.mjs
import { abrirSesionStaging } from './staging-sesion-claude.mjs'
import { sqlStaging } from './op113-sql-staging.mjs'

const s = await abrirSesionStaging()
const vend = await s.sesionOperador('Vendedor E2E Designado', 'vendedor', '4821')
const jefe = await s.sesionOperador('Jefe E2E Staging', 'jefe', '482160')

const num = String(70000000 + Math.floor(Math.random() * 999999))
const RIF = `J-${num}-3`
const resultados = []
const anotar = (c, ok, det) => { resultados.push(ok); console.log(`${ok ? 'OK   ' : 'FALLA'} ${c} — ${det}`) }
const creados = []
try {
  const a = await s.api('/api/clientes/crear', 'POST', { nombre: 'OP113 VIVO F4 original', rif_cedula: RIF, tipo_cliente: 'juridico' }, vend.token)
  if (a.d?.id) creados.push(a.d.id)
  anotar('R1', a.status === 201, `vendedor crea el cliente con RIF ${RIF} → HTTP ${a.status}`)

  for (const [cod, variante] of [['R2', `j${num}3`], ['R3', `J.${num}.3`], ['R4', ` j ${num} 3 `]]) {
    const b = await s.api('/api/clientes/crear', 'POST', { nombre: `OP113 VIVO F4 copia ${cod}`, rif_cedula: variante, tipo_cliente: 'juridico' }, jefe.token)
    if (b.d?.id) creados.push(b.d.id)
    anotar(cod, b.status === 409 && /"OP113 VIVO F4 original" — asignado a Vendedor E2E Designado/.test(b.d?.error || ''),
      `jefe intenta crear otro con "${variante}" → HTTP ${b.status}: ${b.d?.error || ''}`)
  }

  const c = await s.api(`/api/clientes/check-rif?rif=${encodeURIComponent(`j-${num}-3`)}`, 'GET', null, vend.token)
  anotar('R5', c.d?.existe === true && c.d?.nombre === 'OP113 VIVO F4 original' && c.d?.vendedor === 'Vendedor E2E Designado',
    `aviso del formulario con el RIF en minúsculas → existe=${c.d?.existe}, "${c.d?.nombre}", de ${c.d?.vendedor}`)

  const e = await s.api('/api/clientes/actualizar', 'POST', { id: creados[0], nombre: 'OP113 VIVO F4 original', rif_cedula: `j${num}3`, tipo_cliente: 'juridico' }, vend.token)
  anotar('R6', e.status === 200, `editar el propio cliente cambiando solo el formato del RIF → HTTP ${e.status} (sin falsa alarma)`)

  await sqlStaging(`update clientes set activo = false where id = '${creados[0]}'`, true)
  const i = await s.api('/api/clientes/crear', 'POST', { nombre: 'OP113 VIVO F4 tras inactivar', rif_cedula: RIF, tipo_cliente: 'juridico' }, jefe.token)
  if (i.d?.id) creados.push(i.d.id)
  anotar('R7', i.status === 409 && /inactivo: reactívalo/.test(i.d?.error || ''), `con el original inactivo → HTTP ${i.status}: ${i.d?.error || ''}`)
} finally {
  if (creados.length) await sqlStaging(`delete from clientes where id in (${creados.map(x => `'${x}'`).join(',')})`, true)
  const [{ n }] = await sqlStaging(`select count(*)::int n from clientes where nombre like 'OP113 VIVO%'`)
  console.log(`Limpieza: ${n} clientes de prueba restantes`)
  if (n) process.exitCode = 1
}
const fallas = resultados.filter(x => !x).length
console.log(`\n${resultados.length - fallas}/${resultados.length} comprobaciones en vivo OK`)
if (fallas) process.exitCode = 1
