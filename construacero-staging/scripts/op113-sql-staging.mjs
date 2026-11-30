// scripts/op113-sql-staging.mjs — Ejecuta SQL contra la base de STAGING (OP-2026-113).
// Uso:
//   node scripts/op113-sql-staging.mjs "select 1"            (solo lectura)
//   node scripts/op113-sql-staging.mjs --file x.sql --write   (escritura, p. ej. migraciones)
// Variables: OP113_ENV_DIR = carpeta donde está el .env de staging (por defecto, la de este script/..).
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const STAGING = 'spupqgkdsgohxxfoxydl'
const here = path.dirname(fileURLToPath(import.meta.url))
const dirEnv = process.env.OP113_ENV_DIR || path.resolve(here, '..')

function parseEnv(texto) {
  const out = {}
  for (const linea of texto.split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '')
  }
  return out
}
const env = parseEnv(readFileSync(path.join(dirEnv, '.env'), 'utf8'))
const url = env.VITE_SUPABASE_URL || env.SUPABASE_URL || ''
if (!url.includes(STAGING)) throw new Error('Guardia: este .env no es de staging')

export async function sqlStaging(query, escribir = false) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${STAGING}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(escribir ? { query } : { query, read_only: true }),
  })
  const t = await r.text()
  if (r.status >= 300) throw new Error(`SQL ${r.status}: ${t.slice(0, 800)}`)
  return JSON.parse(t)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const escribir = args.includes('--write')
  const iFile = args.indexOf('--file')
  const query = iFile >= 0 ? readFileSync(args[iFile + 1], 'utf8') : args.filter(a => !a.startsWith('--'))[0]
  const res = await sqlStaging(query, escribir)
  console.log(JSON.stringify(res, null, 1))
}
