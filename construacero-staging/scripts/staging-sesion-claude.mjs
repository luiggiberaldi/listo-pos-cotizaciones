// scripts/staging-sesion-claude.mjs — "Llave de entrada" de Claude a STAGING (OP-2026-113).
//
// Para qué: que las pruebas en vivo contra staging corran solas, sin pedirle al dueño que inicie sesión
// y sin usar ni cambiar ninguna contraseña (la del probador nocturno queda intacta).
//
// Cómo: con la llave de servicio de STAGING (construacero-staging/.dev.vars, nunca en GitHub) se pide a
// Supabase un enlace de acceso de un solo uso para la cuenta de prueba del negocio y se canjea al momento
// por una sesión. No se envía ningún correo. La sesión dura lo normal (≈1 hora) y no se guarda en disco.
//
// Guardarraíles:
//   - Se niega a funcionar si la llave o la URL no son del proyecto de staging (spupqgkdsgohxxfoxydl).
//   - Solo abre sesión del negocio de prueba (STAGING_E2E_EMAIL) y solo con usuarios fixture del probador.
//   - Nunca imprime llaves, tokens ni contraseñas.
import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const STAGING_REF = 'spupqgkdsgohxxfoxydl'
export const STAGING_WORKER = 'https://construacero-staging.luigistorelogistics.workers.dev'

const here = path.dirname(fileURLToPath(import.meta.url))
const dirEnv = process.env.OP113_ENV_DIR || path.resolve(here, '..')
const parse = t => Object.fromEntries(String(t).split(/\r?\n/)
  .map(l => l.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/)).filter(Boolean)
  .map(m => [m[1], m[2].replace(/^['"]|['"]$/g, '')]))
const leer = f => { try { return parse(readFileSync(path.join(dirEnv, f), 'utf8')) } catch { return {} } }

export function configStaging() {
  const env = { ...leer('.env'), ...leer('.dev.vars'), ...leer('.env.e2e.local') }
  const url = env.VITE_SUPABASE_URL || env.SUPABASE_URL || ''
  if (!url.includes(STAGING_REF)) throw new Error('Guardia: la URL no es de staging')
  const key = env.SUPABASE_SERVICE_KEY || ''
  let ref = ''
  try { ref = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).ref } catch { /* sin llave */ }
  if (ref !== STAGING_REF) throw new Error('Guardia: la llave de servicio no es de staging')
  if (!env.STAGING_E2E_EMAIL) throw new Error('Falta STAGING_E2E_EMAIL en .env.e2e.local')
  return { env, url, serviceKey: key, anonKey: env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY }
}

/** Abre una sesión del negocio de prueba en staging sin contraseña. Devuelve { jwt, cuentaId, api, sesionOperador }. */
export async function abrirSesionStaging() {
  const { env, url, serviceKey, anonKey } = configStaging()
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const email = env.STAGING_E2E_EMAIL.trim().toLowerCase()
  const { data: link, error: e1 } = await admin.auth.admin.generateLink({ type: 'magiclink', email })
  if (e1) throw new Error(`No se pudo generar el acceso: ${e1.message}`)
  const pub = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: ses, error: e2 } = await pub.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' })
  if (e2 || !ses?.session) throw new Error(`No se pudo canjear el acceso: ${e2?.message || 'sin sesión'}`)
  const jwt = ses.session.access_token
  const cuentaId = ses.user.id

  async function api(ruta, metodo = 'GET', cuerpo = null, tokenOperador = null) {
    const headers = { Authorization: `Bearer ${jwt}`, Accept: 'application/json', Origin: STAGING_WORKER }
    if (tokenOperador) headers['X-Operator-Session'] = tokenOperador
    if (cuerpo) headers['Content-Type'] = 'application/json'
    const r = await fetch(`${STAGING_WORKER}${ruta}`, { method: metodo, headers, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
    const t = await r.text(); let d; try { d = JSON.parse(t) } catch { d = t }
    return { status: r.status, d }
  }

  // Sesión del desarrollador virtual (código de staging) para administrar fixtures.
  const dev = await api('/api/auth/super-admin', 'POST', { code: env.STAGING_E2E_SUPER_CODE || env.DEV_SUPER_CODE })
  const tokenDev = dev.d?.operatorSession?.token
  if (!tokenDev) throw new Error(`No se abrió la sesión de desarrollador (HTTP ${dev.status})`)

  /** Sesión de un usuario fixture del probador nocturno, por nombre y rol, con su PIN conocido. */
  async function sesionOperador(nombre, rol, pin) {
    const ops = (await api('/api/auth/operators', 'GET', null, tokenDev)).d?.operators || []
    const op = ops.find(o => o.nombre === nombre && o.rol === rol)
    if (!op) throw new Error(`No existe el usuario fixture ${nombre} (${rol})`)
    let r = await api('/api/auth/switch-operator', 'POST', { operator_id: op.id, pin }, tokenDev)
    if (!r.d?.operatorSession?.token) {
      // Mismo paso que hace el probador nocturno: reinstalar el PIN conocido del fixture.
      await api(`/api/admin/users/${op.id}`, 'PUT', { nombre, rol, pin }, tokenDev)
      r = await api('/api/auth/switch-operator', 'POST', { operator_id: op.id, pin }, tokenDev)
    }
    if (!r.d?.operatorSession?.token) throw new Error(`No se abrió sesión de ${nombre}`)
    return { id: op.id, nombre, rol, token: r.d.operatorSession.token }
  }

  return { jwt, cuentaId, api, tokenDev, sesionOperador }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const s = await abrirSesionStaging()
  console.log(`Sesión de staging abierta sin contraseña (negocio ${s.cuentaId.slice(0, 8)}…). Desarrollador virtual: OK`)
}
