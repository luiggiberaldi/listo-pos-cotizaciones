// scripts/staging-enlace-navegador.mjs — Dirección para abrir la PÁGINA de staging ya con sesión, sin contraseña.
// Usa la misma llave que staging-sesion-claude.mjs (solo staging): genera un acceso de un solo uso del negocio de
// prueba, lo canjea por una sesión y arma la dirección con la sesión después del "#" (esa parte nunca viaja a un
// servidor). La dirección se guarda en un archivo temporal (no se imprime) y vence en 1 hora.
// Después, en la página, se elige un usuario de prueba con su PIN de prueba (los del probador nocturno).
// Uso (desde construacero-staging): node scripts/staging-enlace-navegador.mjs
import { createClient } from '@supabase/supabase-js'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { configStaging, STAGING_WORKER } from './staging-sesion-claude.mjs'

const { env, url, serviceKey, anonKey } = configStaging()   // se detiene si algo no es de staging
const admin = createClient(url, serviceKey, { auth: { persistSession: false } })
const { data: link, error: e1 } = await admin.auth.admin.generateLink({ type: 'magiclink', email: env.STAGING_E2E_EMAIL.trim().toLowerCase() })
if (e1) throw e1
const pub = createClient(url, anonKey, { auth: { persistSession: false } })
const { data: s, error: e2 } = await pub.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' })
if (e2 || !s?.session) throw e2 || new Error('sin sesión')
const h = new URLSearchParams({
  access_token: s.session.access_token, refresh_token: s.session.refresh_token,
  expires_in: String(s.session.expires_in), expires_at: String(s.session.expires_at), token_type: 'bearer', type: 'magiclink',
})
const archivo = path.join(process.env.TEMP || os.tmpdir(), 'op113-enlace-staging.txt')
writeFileSync(archivo, `${STAGING_WORKER}/#${h}`)
console.log(`Dirección guardada en ${archivo} (vence en 1 hora). Ábrela en el navegador integrado.`)
