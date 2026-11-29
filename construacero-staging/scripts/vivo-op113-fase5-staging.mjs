// scripts/vivo-op113-fase5-staging.mjs — Prueba EN VIVO de OP-2026-113 Fase 5 (clientes parecidos) contra el servidor de STAGING.
// Crea un cliente de prueba, comprueba los avisos por nombre, teléfono y documento con escrituras distintas,
// crea un "parecido" (queda marcado) y borra todo. Uso (desde construacero-staging): node scripts/vivo-op113-fase5-staging.mjs
import { abrirSesionStaging } from './staging-sesion-claude.mjs'
import { sqlStaging } from './op113-sql-staging.mjs'

const s = await abrirSesionStaging()
const vend = await s.sesionOperador('Vendedor E2E Designado', 'vendedor', '4821')
const jefe = await s.sesionOperador('Jefe E2E Staging', 'jefe', '482160')

const tok = 'Zq' + Math.random().toString(36).slice(2, 8)
const tel = '0414' + String(1000000 + Math.floor(Math.random() * 8999999))
const ced = String(11000000 + Math.floor(Math.random() * 8999999))
const resultados = []
const anotar = (c, ok, det) => { resultados.push(ok); console.log(`${ok ? 'OK   ' : 'FALLA'} ${c} — ${det}`) }
const creados = []
const parecidos = async (cuerpo, token = vend.token) => (await s.api('/api/clientes/parecidos', 'POST', cuerpo, token)).d
try {
  const a = await s.api('/api/clientes/crear', 'POST', { nombre: `OP113 Vivo Ferretería ${tok}, C.A.`, telefono: tel, rif_cedula: `V-${ced}`, tipo_cliente: 'natural' }, vend.token)
  if (a.d?.id) creados.push(a.d.id)
  anotar('P1', a.status === 201 && !a.d.posible_duplicado_de, `vendedor crea el cliente original → HTTP ${a.status}, sin marca`)

  const n = await parecidos({ nombre: `FERRETERIA ${tok.toUpperCase()} OP113 VIVO` })
  const pn = n?.parecidos?.find(p => p.id === creados[0])
  anotar('P2', n?.modo === 'avisar' && pn?.motivos?.includes('nombre') && pn?.vendedor === 'Vendedor E2E Designado',
    `nombre en mayúsculas, sin tilde, sin "C.A." y en otro orden → ${pn ? `"${pn.nombre}" de ${pn.vendedor} (${pn.motivo_texto})` : 'sin aviso'}`)

  const t = await parecidos({ nombre: 'Otro nombre cualquiera', telefono: `+58 ${tel.slice(1, 4)}-${tel.slice(4)}` })
  anotar('P3', !!t?.parecidos?.find(p => p.id === creados[0] && p.motivos.includes('telefono')), 'mismo teléfono escrito "+58 414-…" → aviso por teléfono')

  const d = await parecidos({ nombre: 'Otro nombre', rif_cedula: `V-${ced}-5` })
  anotar('P4', !!d?.parecidos?.find(p => p.id === creados[0] && p.motivos.includes('documento')), 'RIF V-<cédula>-5 de la misma persona → aviso por documento')

  const r = await parecidos({ nombre: 'Otro nombre', telefono: '+584000000000', rif_cedula: 'V-00000000' })
  anotar('P5', !r?.parecidos?.some(p => p.id === creados[0]) && (r?.parecidos?.length ?? 0) === 0, `teléfono y documento de relleno → ${r?.parecidos?.length ?? '?'} avisos (esperado 0)`)

  const e = await parecidos({ nombre: `OP113 Vivo Ferretería ${tok}, C.A.`, telefono: tel, exclude: creados[0] })
  anotar('P6', !e?.parecidos?.some(p => p.id === creados[0]), 'editar el propio cliente → no avisa contra sí mismo')

  const b = await s.api('/api/clientes/crear', 'POST', { nombre: `Distribuidora ${tok} OP113`, telefono: tel, tipo_cliente: 'juridico' }, jefe.token)
  if (b.d?.id) creados.push(b.d.id)
  anotar('P7', b.status === 201 && b.d.posible_duplicado_de === creados[0], `el jefe crea igual otro cliente con el mismo teléfono → HTTP ${b.status}, marcado como posible duplicado del original: ${b.d?.posible_duplicado_de === creados[0] ? 'sí' : 'no'}`)

  // Teléfono de un trabajador ("personal de la empresa") en la empresa de prueba
  const telTrab = '0412' + String(1000000 + Math.floor(Math.random() * 8999999))
  const [w] = await sqlStaging(`insert into clientes (nombre, telefono, vendedor_id, cuenta_id, activo, tipo_cliente)
    values ('OP113 Vivo Trabajador ${tok}', '${telTrab}', '${vend.id}', '${s.cuentaId}', true, 'personal') returning id`, true)
  creados.push(w.id)
  const pt = await parecidos({ nombre: 'Cliente Nuevo Cualquiera', telefono: '+58' + telTrab.slice(1) })
  const p0 = pt?.parecidos?.[0]
  anotar('P9', !!p0?.motivos?.includes('telefono_trabajador') && p0.nombre === `OP113 Vivo Trabajador ${tok}`,
    `teléfono de un trabajador → ${p0 ? `${p0.motivo_texto} (${p0.nombre})` : 'sin aviso'}`)
  // Caso real en la empresa principal de staging (copia de producción): el teléfono que se repetía en 6 clientes
  const real = await sqlStaging(`select motivos from buscar_clientes_parecidos('afd14f92-d764-4f85-936f-1faffe7767ea', 'Cliente Nuevo', '+584125331209', null)`, true)
  anotar('P10', real.length === 1 && real[0].motivos.join() === 'telefono_trabajador',
    `caso real (teléfono repetido en 6 clientes) → ${real.length} aviso(s): ${real.map(r => r.motivos.join('+')).join(', ')} (esperado 1: teléfono de trabajador, sin los 6 "duplicados")`)

  const [au] = await sqlStaging(`select count(*)::int n from auditoria where accion = 'CREAR_CLIENTE' and entidad_id::text = '${creados[1]}' and meta->>'posible_duplicado_de' = '${creados[0]}'`)
  anotar('P8', au?.n === 1, 'la bitácora del alta guarda a qué cliente se parecía')
} finally {
  if (creados.length) await sqlStaging(`delete from clientes where id in (${creados.map(x => `'${x}'`).join(',')})`, true)
  const [{ n }] = await sqlStaging(`select count(*)::int n from clientes where nombre like 'OP113%'`)
  console.log(`Limpieza: ${n} clientes de prueba restantes`)
  if (n) process.exitCode = 1
}
const fallas = resultados.filter(x => !x).length
console.log(`\n${resultados.length - fallas}/${resultados.length} comprobaciones en vivo OK`)
if (fallas) process.exitCode = 1
