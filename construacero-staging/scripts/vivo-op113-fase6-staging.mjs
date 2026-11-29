// scripts/vivo-op113-fase6-staging.mjs — Prueba EN VIVO de OP-2026-113 Fase 6 (Empresa / Persona según la letra del documento)
// contra el servidor de STAGING. Crea clientes de prueba, intenta combinaciones cruzadas, edita un cliente viejo cruzado y borra todo.
// Uso (desde construacero-staging): node scripts/vivo-op113-fase6-staging.mjs
import { abrirSesionStaging } from './staging-sesion-claude.mjs'
import { sqlStaging } from './op113-sql-staging.mjs'

const s = await abrirSesionStaging()
const vend = await s.sesionOperador('Vendedor E2E Designado', 'vendedor', '4821')
const jefe = await s.sesionOperador('Jefe E2E Staging', 'jefe', '482160')

const tok = 'Zt' + Math.random().toString(36).slice(2, 8)
const num = () => String(11000000 + Math.floor(Math.random() * 8999999))
const tel = () => '0414' + String(1000000 + Math.floor(Math.random() * 8999999))
const resultados = []
const anotar = (c, ok, det) => { resultados.push(ok); console.log(`${ok ? 'OK   ' : 'FALLA'} ${c} — ${det}`) }
const creados = []
const crear = async (nombre, rif, tipo, token = vend.token) => {
  const r = await s.api('/api/clientes/crear', 'POST', { nombre: `OP113 F6 ${nombre} ${tok}`, rif_cedula: rif, telefono: tel(), tipo_cliente: tipo }, token)
  if (r.d?.id) creados.push(r.d.id)
  return r
}
try {
  const p1 = await crear('Ferreteria Persona', `J-${num()}-1`, 'natural')
  anotar('P1', p1.status === 400 && /Cambia el tipo a Jurídico/.test(p1.d?.error || ''), `persona (Natural) con RIF J → HTTP ${p1.status}: "${p1.d?.error}"`)

  const p2 = await crear('Empresa Con Cedula', `V${num()}`, 'juridico')
  anotar('P2', p2.status === 400 && /Cambia el tipo a Natural/.test(p2.d?.error || ''), `empresa (Jurídico) con cédula V → HTTP ${p2.status}`)

  const p3 = await crear('Alcaldia', `G-${num()}-0`, 'juridico')
  anotar('P3', p3.status === 201 && p3.d?.tipo_cliente === 'juridico', `empresa con RIF G (gobierno) → HTTP ${p3.status}`)

  const p4 = await crear('Comuna', `C-${num()}-2`, 'juridico')
  anotar('P4', p4.status === 201, `empresa con RIF C (comunal) → HTTP ${p4.status}`)

  const p5 = await crear('Turista', `P${num()}`, 'natural')
  anotar('P5', p5.status === 201, `persona con pasaporte P → HTTP ${p5.status}`)

  const p6 = await crear('Jefe Tambien', `J-${num()}-3`, 'natural', jefe.token)
  anotar('P6', p6.status === 400, `el jefe tampoco puede crear una persona con RIF J → HTTP ${p6.status}`)

  // Cliente viejo cruzado (como los 130 de producción): se crea directo en la base, sin pasar por la regla.
  const rifViejo = `J-${num()}-4`
  const [v] = await sqlStaging(`insert into clientes (nombre, rif_cedula, telefono, vendedor_id, cuenta_id, activo, tipo_cliente)
    values ('OP113 F6 Viejo Cruzado ${tok}', '${rifViejo}', '${tel()}', '${vend.id}', '${s.cuentaId}', true, 'natural') returning id`, true)
  creados.push(v.id)
  const ver = await s.api('/api/clientes/lookup', 'POST', { ids: [v.id] }, vend.token)
  const visto = (Array.isArray(ver.d) ? ver.d : ver.d?.clientes || ver.d?.data || []).some(c => c.id === v.id)
  anotar('P7', ver.status === 200 && visto, `el cliente viejo cruzado se sigue viendo sin problema → HTTP ${ver.status}`)

  const base = { id: v.id, nombre: `OP113 F6 Viejo Cruzado ${tok}`, rif_cedula: rifViejo, telefono: tel(), estado: 'Carabobo', ciudad: 'Valencia' }
  const e1 = await s.api('/api/clientes/actualizar', 'POST', { ...base, tipo_cliente: 'natural' }, vend.token)
  anotar('P8', e1.status === 400, `editarlo sin corregir el tipo → HTTP ${e1.status} (se pide corregir)`)

  const e2 = await s.api('/api/clientes/actualizar', 'POST', { ...base, tipo_cliente: 'juridico' }, vend.token)
  const [g] = await sqlStaging(`select tipo_cliente from clientes where id = '${v.id}'`)
  anotar('P9', e2.status === 200 && g?.tipo_cliente === 'juridico', `editarlo corrigiendo el tipo a Jurídico → HTTP ${e2.status}, guardado como ${g?.tipo_cliente}`)
} finally {
  if (creados.length) await sqlStaging(`delete from clientes where id in (${creados.map(x => `'${x}'`).join(',')})`, true)
  const [{ n }] = await sqlStaging(`select count(*)::int n from clientes where nombre like 'OP113%'`)
  console.log(`Limpieza: ${n} clientes de prueba restantes`)
  if (n) process.exitCode = 1
}
const fallas = resultados.filter(x => !x).length
console.log(`\n${resultados.length - fallas}/${resultados.length} comprobaciones en vivo OK`)
if (fallas) process.exitCode = 1
