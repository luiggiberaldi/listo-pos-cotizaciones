// scripts/vivo-op113-staging.mjs — Prueba EN VIVO de OP-2026-113 (Fases 1 y 2) contra el servidor de STAGING.
// Crea 2 clientes de prueba con usuarios fixture del probador nocturno, revisa la base y los borra al final.
// Requiere .env y .env.e2e.local de staging. Uso: node scripts/vivo-op113-staging.mjs
import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sqlStaging } from './op113-sql-staging.mjs'

const STAGING = 'spupqgkdsgohxxfoxydl'
const WORKER = 'https://construacero-staging.luigistorelogistics.workers.dev'
const here = path.dirname(fileURLToPath(import.meta.url))
const dirEnv = process.env.OP113_ENV_DIR || path.resolve(here, '..')
const parse = t => Object.fromEntries(t.split(/\r?\n/).map(l => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)).filter(Boolean).map(m => [m[1], m[2].replace(/^['"]|['"]$/g, '')]))
const leer = f => { try { return parse(readFileSync(path.join(dirEnv, f), 'utf8')) } catch { return {} } }
const env = { ...leer('.env'), ...leer('.env.e2e.local') }
if (!(env.VITE_SUPABASE_URL || '').includes(STAGING)) throw new Error('Guardia: solo staging')

const sb = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } })
const { data: login, error } = await sb.auth.signInWithPassword({ email: env.STAGING_E2E_EMAIL.trim().toLowerCase(), password: env.STAGING_E2E_PASSWORD })
if (error) throw new Error(`Login rechazado: ${error.message}`)
const jwt = login.session.access_token

async function api(ruta, metodo = 'GET', cuerpo = null, token = null) {
  const headers = { Authorization: `Bearer ${jwt}`, Accept: 'application/json', Origin: WORKER }
  if (token) headers['X-Operator-Session'] = token
  if (cuerpo) headers['Content-Type'] = 'application/json'
  const r = await fetch(`${WORKER}${ruta}`, { method: metodo, headers, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
  const t = await r.text(); let d; try { d = JSON.parse(t) } catch { d = t }
  return { status: r.status, d }
}

const dev = await api('/api/auth/super-admin', 'POST', { code: env.DEV_SUPER_CODE })
const devToken = dev.d?.operatorSession?.token
if (!devToken) throw new Error('Sin sesión de desarrollador')
const ops = (await api('/api/auth/operators', 'GET', null, devToken)).d?.operators || []
const vend = ops.find(o => o.nombre === 'Vendedor E2E Designado' && o.rol === 'vendedor')
const jefe = ops.find(o => o.nombre === 'Jefe E2E Staging' && o.rol === 'jefe')
if (!vend || !jefe) throw new Error('Faltan los usuarios fixture del probador nocturno')
async function sesion(op, pin) {
  let r = await api('/api/auth/switch-operator', 'POST', { operator_id: op.id, pin }, devToken)
  if (!r.d?.operatorSession?.token) {
    // Mismo paso que hace el probador nocturno: reinstalar el PIN conocido del fixture.
    await api(`/api/admin/users/${op.id}`, 'PUT', { nombre: op.nombre, rol: op.rol, pin }, devToken)
    r = await api('/api/auth/switch-operator', 'POST', { operator_id: op.id, pin }, devToken)
  }
  if (!r.d?.operatorSession?.token) throw new Error(`No abrió sesión ${op.nombre}`)
  return r.d.operatorSession.token
}
const tVend = await sesion(vend, '4821')
const tJefe = await sesion(jefe, '482160')

const marca = `OP113 VIVO ${Date.now()}`
const resultados = []
const anotar = (c, ok, det) => { resultados.push(ok); console.log(`${ok ? 'OK   ' : 'FALLA'} ${c} — ${det}`) }
const creados = []
try {
  const a = await api('/api/clientes', 'POST', { nombre: `${marca} A`, vendedor_id: jefe.id }, tVend)
  if (a.d?.id) creados.push(a.d.id)
  anotar('V1', a.status === 201 && a.d.vendedor_id === vend.id && a.d.creado_por === vend.id,
    `vendedor intenta crear a nombre del jefe → dueño=${a.d?.vendedor_id === vend.id ? 'el vendedor' : a.d?.vendedor_id} creado_por=${a.d?.creado_por === vend.id ? 'el vendedor' : a.d?.creado_por} (HTTP ${a.status})`)

  const b = await api('/api/clientes', 'POST', { nombre: `${marca} B`, vendedor_id: vend.id }, tJefe)
  if (b.d?.id) creados.push(b.d.id)
  anotar('V2', b.status === 201 && b.d.vendedor_id === vend.id && b.d.creado_por === jefe.id,
    `jefe crea a nombre del vendedor → dueño=${b.d?.vendedor_id === vend.id ? 'el vendedor' : b.d?.vendedor_id} creado_por=${b.d?.creado_por === jefe.id ? 'el jefe' : b.d?.creado_por} (HTTP ${b.status})`)

  if (creados.length) {
    const ids = creados.map(i => `'${i}'`).join(',')
    const filas = await sqlStaging(`select id, dueno_original_id, dueno_original_fuente, creado_por_nombre from clientes where id in (${ids})`)
    anotar('V3', filas.length === 2 && filas.every(f => f.dueno_original_id === vend.id && f.dueno_original_fuente === 'registro'),
      `dueño original guardado como "registro" en ${filas.filter(f => f.dueno_original_fuente === 'registro').length}/2`)
    const aud = await sqlStaging(`select count(*)::int n from auditoria where accion = 'CREAR_CLIENTE' and entidad_id::text in (${ids})`)
    anotar('V4', aud[0].n === 2, `anotaciones CREAR_CLIENTE en la bitácora: ${aud[0].n}/2`)
    const cam = await sqlStaging(`select count(*)::int n from auditoria_cambios where tabla = 'clientes' and tipo = 'INSERT' and registro_id in (${ids}) and operador_id is not null`)
    anotar('V5', cam[0].n === 2, `cámara de Auditoría 2.0 con operador: ${cam[0].n}/2`)
  }
} finally {
  if (creados.length) {
    await sqlStaging(`delete from clientes where id in (${creados.map(i => `'${i}'`).join(',')})`, true)
    const quedan = await sqlStaging(`select count(*)::int n from clientes where nombre like 'OP113 VIVO%'`)
    console.log(`Limpieza: ${quedan[0].n} clientes de prueba restantes`)
  }
}
const fallas = resultados.filter(x => !x).length
console.log(`\n${resultados.length - fallas}/${resultados.length} comprobaciones en vivo OK`)
if (fallas) process.exit(1)
