// scripts/vivo-op113-staging.mjs — Prueba EN VIVO de OP-2026-113 (Fases 1 y 2) contra el servidor de STAGING.
// Entra sola con la "llave de entrada" (staging-sesion-claude.mjs), crea 2 clientes de prueba con usuarios
// fixture del probador nocturno, revisa la base y los borra al final.
// Uso (desde construacero-staging): node scripts/vivo-op113-staging.mjs
import { abrirSesionStaging } from './staging-sesion-claude.mjs'
import { sqlStaging } from './op113-sql-staging.mjs'

const s = await abrirSesionStaging()
const vend = await s.sesionOperador('Vendedor E2E Designado', 'vendedor', '4821')
const jefe = await s.sesionOperador('Jefe E2E Staging', 'jefe', '482160')

const marca = `OP113 VIVO ${Date.now()}`
const resultados = []
const anotar = (c, ok, det) => { resultados.push(ok); console.log(`${ok ? 'OK   ' : 'FALLA'} ${c} — ${det}`) }
const creados = []
try {
  const a = await s.api('/api/clientes/crear', 'POST', { nombre: `${marca} A`, vendedor_id: jefe.id }, vend.token)
  if (a.d?.id) creados.push(a.d.id)
  anotar('V1', a.status === 201 && a.d.vendedor_id === vend.id && a.d.creado_por === vend.id,
    `vendedor intenta crear a nombre del jefe → dueño=${a.d?.vendedor_id === vend.id ? 'el vendedor' : a.d?.vendedor_id} · creado_por=${a.d?.creado_por === vend.id ? 'el vendedor' : a.d?.creado_por} (HTTP ${a.status})`)

  const b = await s.api('/api/clientes/crear', 'POST', { nombre: `${marca} B`, vendedor_id: vend.id }, jefe.token)
  if (b.d?.id) creados.push(b.d.id)
  anotar('V2', b.status === 201 && b.d.vendedor_id === vend.id && b.d.creado_por === jefe.id,
    `jefe crea a nombre del vendedor → dueño=${b.d?.vendedor_id === vend.id ? 'el vendedor' : b.d?.vendedor_id} · creado_por=${b.d?.creado_por === jefe.id ? 'el jefe' : b.d?.creado_por} (HTTP ${b.status})`)

  if (creados.length) {
    const ids = creados.map(i => `'${i}'`).join(',')
    const filas = await sqlStaging(`select id, dueno_original_id, dueno_original_fuente from clientes where id in (${ids})`)
    anotar('V3', filas.length === 2 && filas.every(f => f.dueno_original_id === vend.id && f.dueno_original_fuente === 'registro'),
      `dueño original guardado como "registro": ${filas.filter(f => f.dueno_original_fuente === 'registro').length}/2`)
    const ed = await s.api('/api/clientes/actualizar', 'POST', { id: creados[0], nombre: `${marca} A editado`, creado_por: jefe.id }, vend.token)
    const [tras] = await sqlStaging(`select nombre, creado_por from clientes where id = '${creados[0]}'`)
    anotar('V4', tras?.creado_por === vend.id,
      `editar el cliente no cambia "creado por" (edición HTTP ${ed.status}, creado_por sigue siendo ${tras?.creado_por === vend.id ? 'el vendedor' : tras?.creado_por})`)
    const aud = await sqlStaging(`select count(*)::int n from auditoria where accion = 'CREAR_CLIENTE' and entidad_id::text in (${ids})`)
    anotar('V5', aud[0].n === 2, `anotaciones CREAR_CLIENTE en la bitácora: ${aud[0].n}/2`)
    const cam = await sqlStaging(`select count(*)::int n from auditoria_cambios where tabla = 'clientes' and tipo = 'INSERT' and registro_id in (${ids}) and operador_id is not null`)
    anotar('V6', cam[0].n === 2, `cámara de Auditoría 2.0 con operador: ${cam[0].n}/2`)
  }
} finally {
  if (creados.length) {
    await sqlStaging(`delete from clientes where id in (${creados.map(i => `'${i}'`).join(',')})`, true)
  }
  const quedan = await sqlStaging(`select count(*)::int n from clientes where nombre like 'OP113 VIVO%'`)
  console.log(`Limpieza: ${quedan[0].n} clientes de prueba restantes`)
}
const fallas = resultados.filter(x => !x).length
console.log(`\n${resultados.length - fallas}/${resultados.length} comprobaciones en vivo OK`)
if (fallas) process.exit(1)
