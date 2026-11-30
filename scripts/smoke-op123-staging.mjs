#!/usr/bin/env node
// scripts/smoke-op123-staging.mjs
// OP-2026-123: Ensayo de migración + vuelta atrás + reaplicación y prueba E2E
// en vivo contra STAGING (spupqgkdsgohxxfoxydl + construacero-staging).
// JAMÁS toca producción (guardia dura doble por project ref y ping del Worker).

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { partirLineasPago } from '../src/utils/abonoSobrante.js'
import { procesarMovimientosCxcCierre } from '../api/handlers/finanzas-sync.js'

const STAGING_REF = 'spupqgkdsgohxxfoxydl'
const WORKER_STAGING = 'https://construacero-staging.luigistorelogistics.workers.dev'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..')
const credDir = fs.existsSync(path.join(repoRoot, 'construacero-staging', '.env'))
  ? path.join(repoRoot, 'construacero-staging')
  : 'c:/Users/luigg/Desktop/construacero/construacero-staging'

function leerEnv(file) {
  const out = {}
  if (!fs.existsSync(file)) return out
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(raw.trim())
    if (m && !raw.trim().startsWith('#')) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  return out
}

const cfg = {
  ...leerEnv(path.join(credDir, '.env')),
  ...leerEnv(path.join(credDir, '.dev.vars')),
  ...leerEnv(path.join(credDir, '.env.e2e.local')),
}

const SUPABASE_URL = cfg.SUPABASE_URL || cfg.VITE_SUPABASE_URL
const SUPABASE_ANON_KEY = cfg.SUPABASE_ANON_KEY || cfg.VITE_SUPABASE_ANON_KEY
const SUPABASE_SERVICE_KEY = cfg.SUPABASE_SERVICE_KEY
const ACCESS_TOKEN_MGMT = cfg.SUPABASE_ACCESS_TOKEN

if (!SUPABASE_URL || !SUPABASE_URL.includes(STAGING_REF)) {
  throw new Error(`GUARDIA DURA: SUPABASE_URL no apunta a staging (${STAGING_REF})`)
}
if (!SUPABASE_SERVICE_KEY || !ACCESS_TOKEN_MGMT) {
  throw new Error('Faltan credenciales locales de staging (.env / .dev.vars)')
}

async function sqlStaging(query) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${STAGING_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ACCESS_TOKEN_MGMT}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  })
  const txt = await r.text()
  if (!r.ok) throw new Error(`SQL Staging HTTP ${r.status}: ${txt.slice(0, 500)}`)
  return txt ? JSON.parse(txt) : []
}

const resultados = []
function check(nombre, condicion, detalle = '') {
  if (!condicion) {
    resultados.push({ nombre, ok: false, detalle })
    throw new Error(`FALLÓ [${nombre}]: ${detalle}`)
  }
  resultados.push({ nombre, ok: true, detalle })
  console.log(`  ✅ ${nombre}${detalle ? ` — ${detalle}` : ''}`)
}

// ── Paso 1: Migración + ensayo real de vuelta atrás + reaplicación ───────────
if (process.argv.includes('--migrar')) {
  console.log('\n1) Ensayo de migración 338 + vuelta atrás + reaplicación en staging...')
  const sqlApply = fs.readFileSync(path.join(repoRoot, 'supabase/staging/338_staging_abono_sobrante_y_pareja.sql'), 'utf8')
  const sqlRollback = fs.readFileSync(path.join(repoRoot, 'supabase/staging/338_staging_abono_sobrante_y_pareja_rollback.sql'), 'utf8')

  const [antes] = await sqlStaging(`
    SELECT count(*)::int AS clientes,
           coalesce(round(sum(saldo_pendiente), 2), 0)::text AS deuda_total,
           coalesce(round(sum(saldo_a_favor), 2), 0)::text AS favor_total
    FROM public.clientes;
  `)

  const t0 = Date.now()
  await sqlStaging(sqlApply)
  await sqlStaging(sqlRollback)
  const [trasRollback] = await sqlStaging(`
    SELECT count(*)::int AS clientes,
           coalesce(round(sum(saldo_pendiente), 2), 0)::text AS deuda_total,
           coalesce(round(sum(saldo_a_favor), 2), 0)::text AS favor_total
    FROM public.clientes;
  `)
  check(
    'Ensayo de vuelta atrás (rollback 338) sin pérdida de datos',
    trasRollback.clientes === antes.clientes && trasRollback.deuda_total === antes.deuda_total && trasRollback.favor_total === antes.favor_total,
    `${trasRollback.clientes} clientes · deuda $${trasRollback.deuda_total} · favor $${trasRollback.favor_total}`,
  )

  await sqlStaging(sqlApply)
  const msMig = Date.now() - t0
  const [colOk] = await sqlStaging(`
    SELECT exists(
      SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='cuentas_por_cobrar' AND column_name='pago_grupo_id'
    ) AS tiene_col,
    exists(
      SELECT 1 FROM pg_proc WHERE proname='cxc_anular_pago_dividido' AND pronamespace='public'::regnamespace
    ) AS tiene_fn;
  `)
  check('Migración 338 activa en staging', colOk.tiene_col && colOk.tiene_fn, `ciclo completo en ${msMig} ms`)
}

if (process.argv.includes('--solo-migrar')) {
  console.log('\nMigración 338 verificada y activa en staging.')
  process.exit(0)
}

// ── Paso 2: Prueba E2E en vivo contra Worker construacero-staging ────────────
console.log('\n2) Verificación E2E en vivo contra Worker construacero-staging...')
const pingRes = await fetch(`${WORKER_STAGING}/api/ping`)
const pingRef = pingRes.headers.get('X-Supabase-Project-Ref')
check('Ping del Worker apunta a staging', pingRes.ok && pingRef === STAGING_REF, `ref=${pingRef}`)

const sbAnon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } })
const sbSvc = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, { auth: { persistSession: false } })

const { data: usersList, error: usersErr } = await sbSvc.auth.admin.listUsers({ page: 1, perPage: 50 })
if (usersErr || !usersList?.users?.length) throw new Error(`No se pudieron listar cuentas de staging: ${usersErr?.message}`)
const authUser = usersList.users[0]
const targetEmail = authUser.email

const { data: linkData, error: linkErr } = await sbSvc.auth.admin.generateLink({
  type: 'magiclink',
  email: targetEmail,
})
if (linkErr || !linkData?.properties?.hashed_token) throw new Error(`No se pudo abrir sesión de staging: ${linkErr?.message}`)
const { data: otpData, error: otpErr } = await sbAnon.auth.verifyOtp({
  token_hash: linkData.properties.hashed_token,
  type: 'magiclink',
})
if (otpErr || !otpData?.session?.access_token) throw new Error(`verifyOtp staging falló: ${otpErr?.message}`)
const jwt = otpData.session.access_token
const cuentaId = otpData.user.id

// Abrir sesión de desarrollador / administración
async function workerCall(ruta, method = 'GET', body = null, opToken = null, opId = null) {
  const headers = {
    Authorization: `Bearer ${jwt}`,
    Accept: 'application/json',
    Origin: WORKER_STAGING,
  }
  if (opToken) headers['X-Operator-Session'] = opToken
  if (opId) headers['X-Operator-Id'] = opId
  if (body) headers['Content-Type'] = 'application/json'
  const r = await fetch(`${WORKER_STAGING}${ruta}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })
  const txt = await r.text()
  let json = null
  try { json = txt ? JSON.parse(txt) : null } catch { json = { raw: txt } }
  return { status: r.status, ok: r.ok, data: json }
}

const superRes = await workerCall('/api/auth/super-admin', 'POST', { code: cfg.DEV_SUPER_CODE })
check('Sesión base autorizada abierta', superRes.ok && !!superRes.data?.operatorSession?.token)
const superToken = superRes.data.operatorSession.token

// Crear operador sintético temporal con rol real 'administracion' (se limpia al final)
const opCreado = await workerCall('/api/admin/users', 'POST', {
  nombre: `OP123 Admin Prueba ${String(Date.now()).slice(-4)}`,
  rol: 'administracion',
  pin: '482916',
  color: '#059669',
}, superToken)
if (!opCreado.ok) throw new Error(`No se pudo crear operador temporal: ${JSON.stringify(opCreado.data)}`)
const opId = opCreado.data.id || opCreado.data.user?.id

const switchRes = await workerCall('/api/auth/switch-operator', 'POST', { operator_id: opId, pin: '482916' })
check('Sesión real de rol administracion abierta', switchRes.ok && !!switchRes.data?.operatorSession?.token, `id=${opId}`)
const opToken = switchRes.data.operatorSession.token
const clienteTestId = crypto.randomUUID()
const cargo1Id = crypto.randomUUID()
const cargo2Id = crypto.randomUUID()
const rifSintetico = `J-99${String(Date.now()).slice(-7)}-3`

try {
  // Crear cliente sintético con 2 cargos exactos como el caso real ($32.38 + $81.60 = $113.98)
  const { error: errCli } = await sbSvc.from('clientes').insert({
    id: clienteTestId,
    cuenta_id: cuentaId,
    nombre: 'OP123 CLIENTE PRUEBA SOBRANTE',
    rif_cedula: rifSintetico,
    tipo_cliente: 'juridico',
    vendedor_id: opId,
    activo: true,
    saldo_pendiente: 0,
    saldo_a_favor: 0,
    telefono: '04149990123',
  })
  if (errCli) throw new Error(`Insert cliente prueba falló: ${errCli.message}`)

  const { error: errCxc } = await sbSvc.from('cuentas_por_cobrar').insert([
    {
      id: cargo1Id,
      cuenta_id: cuentaId,
      cliente_id: clienteTestId,
      tipo: 'cargo',
      metodo_pago: 'cxc',
      monto_usd: 32.38,
      saldo_usd: 32.38,
      registrado_por: opId,
      descripcion: 'Cargo de prueba #4841',
    },
    {
      id: cargo2Id,
      cuenta_id: cuentaId,
      cliente_id: clienteTestId,
      tipo: 'cargo',
      metodo_pago: 'cxc',
      monto_usd: 81.60,
      saldo_usd: 113.98,
      registrado_por: opId,
      descripcion: 'Cargo de prueba #4844',
    },
  ])
  if (errCxc) throw new Error(`Insert cargos prueba falló: ${errCxc.message}`)

  const [cliInicial] = await sqlStaging(`SELECT saldo_pendiente::numeric(12,2) AS d, saldo_a_favor::numeric(12,2) AS f FROM public.clientes WHERE id='${clienteTestId}';`)
  check('Deuda inicial sembrada igual al caso real ($113.98)', Number(cliInicial.d) === 113.98 && Number(cliInicial.f) === 0, `deuda=$${cliInicial.d}`)

  // Caso A (G3): Cruce con sobrante a favor -> rechazado con 400 EXCEDENTE_NO_MONETARIO
  const rCruce = await workerCall('/api/cxc/abono', 'POST', {
    clienteId: clienteTestId,
    monto: 113.98,
    formaPago: JSON.stringify([{ metodo: 'Cruce', monto: 113.98, referencia: 'CR-1' }]),
    excedenteAFavor: 256.02,
    formaPagoExcedente: JSON.stringify([{ metodo: 'Cruce', monto: 256.02, referencia: 'CR-1' }]),
    descripcion: 'Cruce contra flete',
  }, opToken)
  check('Guardarraíl G3 bloquea sobrante a favor desde Cruce', rCruce.status === 400 && rCruce.data?.code === 'EXCEDENTE_NO_MONETARIO', `status=${rCruce.status}`)

  // Caso B: Pago combinado de $370.00 ($200 Efectivo $ + $170 Transf. / Pago Móvil) -> $113.98 abono + $256.02 saldo a favor
  const { lineasAbono, lineasExcedente } = partirLineasPago([
    { metodo: 'Efectivo $', monto: 200, referencia: 'EF-200' },
    { metodo: 'Transf. / Pago Móvil', monto: 170, referencia: 'PM-170' },
  ], 113.98)
  const idemKey = `op123-smoke-${Date.now()}`

  const rPago = await workerCall('/api/cxc/abono', 'POST', {
    clienteId: clienteTestId,
    monto: 113.98,
    formaPago: JSON.stringify(lineasAbono),
    referencia: 'EF-200',
    descripcion: 'Abono recibido (de pago total $370.00; $256.02 pasaron a saldo a favor)',
    excedenteAFavor: 256.02,
    formaPagoExcedente: JSON.stringify(lineasExcedente),
    descripcionExcedente: 'Sobrante a saldo a favor (de pago total $370.00)',
    idempotencyKey: idemKey,
  }, opToken)
  check(
    'Pago combinado de $370 guardado en un solo paso',
    rPago.ok && rPago.data?.nuevoSaldo === 0 && rPago.data?.nuevoSaldoFavor === 256.02 && !!rPago.data?.pagoGrupoId,
    `deuda=$${rPago.data?.nuevoSaldo} · favor=$${rPago.data?.nuevoSaldoFavor}`,
  )

  // Caso C (G6): Doble clic con misma clave -> idempotent=true, sin duplicar filas
  const rDoble = await workerCall('/api/cxc/abono', 'POST', {
    clienteId: clienteTestId,
    monto: 113.98,
    formaPago: JSON.stringify(lineasAbono),
    excedenteAFavor: 256.02,
    formaPagoExcedente: JSON.stringify(lineasExcedente),
    idempotencyKey: idemKey,
  }, opToken)
  check('Guardarraíl G6 frena doble clic sin duplicar dinero', rDoble.ok && rDoble.data?.idempotent === true && rDoble.data?.id === rPago.data.id)

  // Caso D (G2 + Auditor nocturno + Cierre Diario + Auditoría 2.0)
  const [estadoBd] = await sqlStaging(`
    SELECT cl.saldo_pendiente::numeric(12,2) AS deuda_col,
           cl.saldo_a_favor::numeric(12,2) AS favor_col,
           (SELECT count(*)::int FROM public.v_cxc_pagado_de_mas v WHERE v.cliente_id = cl.id) AS pagado_de_mas_n,
           (SELECT count(*)::int FROM public.cuentas_por_cobrar c WHERE c.cliente_id = cl.id AND c.pago_grupo_id = '${rPago.data.pagoGrupoId}') AS filas_grupo,
           (SELECT count(*)::int FROM public.auditoria a WHERE a.entidad_id = cl.id AND a.accion = 'REGISTRAR_ABONO_CON_SOBRANTE') AS aud_n
    FROM public.clientes cl WHERE cl.id = '${clienteTestId}';
  `)
  check(
    'Saldos exactos en BD y CERO pagos de más (G2)',
    Number(estadoBd.deuda_col) === 0 && Number(estadoBd.favor_col) === 256.02 && estadoBd.pagado_de_mas_n === 0 && estadoBd.filas_grupo === 2 && estadoBd.aud_n === 1,
    `deuda=$${estadoBd.deuda_col} · favor=$${estadoBd.favor_col} · pagado_de_mas=${estadoBd.pagado_de_mas_n}`,
  )

  const movsCliente = await sqlStaging(`
    SELECT id, tipo, monto_usd, forma_pago_abono, referencia, despacho_id, descripcion
    FROM public.cuentas_por_cobrar WHERE cliente_id = '${clienteTestId}' AND tipo IN ('abono', 'credito');
  `)
  const cierre = procesarMovimientosCxcCierre(movsCliente, 50)
  check(
    'Cierre Diario cuadra los $370 en sus carteras reales ($200 Efectivo $ + $170 Pago Móvil)',
    cierre.cobrosCxcLiquidosUsd === 113.98 && cierre.anticiposSaldoFavorUsd === 256.02 && cierre.desglose.efectivo_usd === 200 && cierre.desglose.pago_movil_ves === 8500,
    `efectivo=$${cierre.desglose.efectivo_usd} · pago_movil=Bs.${cierre.desglose.pago_movil_ves}`,
  )

  // Caso E (G7): Si el cliente consume $10 de ese saldo a favor, prohibido anular el pago completo
  const consumoTempId = crypto.randomUUID()
  const { error: errCons } = await sbSvc.from('cuentas_por_cobrar').insert({
    id: consumoTempId,
    cuenta_id: cuentaId,
    cliente_id: clienteTestId,
    tipo: 'consumo_credito',
    monto_usd: 10,
    saldo_usd: 246.02,
    registrado_por: opId,
    forma_pago_abono: 'Saldo a favor',
    descripcion: 'Consumo temporal para probar guardarraíl G7',
  })
  if (errCons) throw new Error(`Insert consumo prueba falló: ${errCons.message}`)
  const rAnularBloq = await workerCall('/api/cxc/revertir-abono', 'POST', {
    abonoId: rPago.data.id,
    motivo: 'Prueba de bloqueo cuando el crédito ya se usó',
    anularPareja: true,
  }, opToken)
  check('Guardarraíl G7 impide anular en pareja si ya gastó saldo a favor', rAnularBloq.status === 400 && String(rAnularBloq.data?.error || '').includes('ya usó parte'))
  await sqlStaging(`PERFORM_CLEANUP: SELECT 1;`).catch(() => {})
  await sqlStaging(`
    BEGIN;
    SET LOCAL app.skip_audit_triggers = '1';
    DELETE FROM public.cuentas_por_cobrar WHERE id = '${consumoTempId}';
    DELETE FROM public.cxc_movimientos_borrados WHERE movimiento_id = '${consumoTempId}';
    COMMIT;
  `)

  // Caso F: Anulación en pareja exitosa restaura deuda ($113.98) y saldo a favor ($0.00) y archiva ambos
  const rAnularOk = await workerCall('/api/cxc/revertir-abono', 'POST', {
    abonoId: rPago.data.id,
    motivo: 'Cargado al cliente equivocado en prueba OP-123',
    anularPareja: true,
  }, opToken)
  check(
    'Anulación en pareja restaura deuda $113.98 y favor $0.00',
    rAnularOk.ok && rAnularOk.data?.anuladoPareja === true && rAnularOk.data?.nuevoSaldoPendiente === 113.98 && rAnularOk.data?.nuevoSaldoFavor === 0,
    `deuda=$${rAnularOk.data?.nuevoSaldoPendiente} · favor=$${rAnularOk.data?.nuevoSaldoFavor}`,
  )

  const [archivados] = await sqlStaging(`
    SELECT count(*)::int AS n FROM public.cxc_movimientos_borrados
    WHERE cliente_id = '${clienteTestId}' AND origen = 'anular_pago_dividido';
  `)
  check('Ambas filas quedaron archivadas en cxc_movimientos_borrados', archivados.n === 2, `copias=${archivados.n}`)

  // Caso G: Opción "Se entregó vuelto al cliente" ($120 recibidos sobre $113.98 -> vuelto $6.02)
  const rVuelto = await workerCall('/api/cxc/abono', 'POST', {
    clienteId: clienteTestId,
    monto: 113.98,
    formaPago: JSON.stringify([{ metodo: 'Efectivo $', monto: 113.98, referencia: '' }]),
    descripcion: 'Abono recibido · Recibido $120.00, vuelto entregado $6.02',
    vueltoEntregado: 6.02,
    idempotencyKey: `op123-vuelto-${Date.now()}`,
    confirmarDuplicado: true,
  }, opToken)
  check('Opción de vuelto entregado salda exacto sin inflar saldo a favor', rVuelto.ok && rVuelto.data?.nuevoSaldo === 0 && !rVuelto.data?.creditoId)

  // Verificar integridad de sellos SHA-256 de Auditoría 2.0
  const rCadena = await workerCall('/api/admin/audit/verificar-cadena', 'GET', null, opToken)
  check('Sellos SHA-256 de Auditoría 2.0 íntegros tras todas las operaciones', rCadena.ok && rCadena.data?.ok === true, `revisadas=${rCadena.data?.revisadas}`)
} finally {
  // Limpieza total sin dejar basura en staging y sin romper la cadena SHA-256 de auditoria_cambios
  await sqlStaging(`
    BEGIN;
    SET LOCAL app.skip_audit_triggers = '1';
    SET LOCAL app.permitir_limpieza_auditoria = '1';
    DELETE FROM public.cxc_movimientos_borrados WHERE cliente_id IN (SELECT id FROM public.clientes WHERE nombre LIKE 'OP123 CLIENTE PRUEBA%');
    DELETE FROM public.cuentas_por_cobrar WHERE cliente_id IN (SELECT id FROM public.clientes WHERE nombre LIKE 'OP123 CLIENTE PRUEBA%');
    DELETE FROM public.clientes WHERE nombre LIKE 'OP123 CLIENTE PRUEBA%';
    DELETE FROM public.auditoria WHERE usuario_id IN (SELECT id FROM public.usuarios WHERE nombre LIKE 'OP123 Admin Prueba%');
    DELETE FROM public.operator_sessions WHERE operator_id IN (SELECT id FROM public.usuarios WHERE nombre LIKE 'OP123 Admin Prueba%');
    DELETE FROM public.usuarios WHERE nombre LIKE 'OP123 Admin Prueba%';
    COMMIT;
  `)
}

const [residuo] = await sqlStaging(`SELECT count(*)::int AS n FROM public.clientes WHERE id = '${clienteTestId}';`)
check('Limpieza final con 0 filas residuales en staging', residuo.n === 0)

console.log(`\n🎉 OP-2026-123 STAGING SMOKE: ${resultados.length}/${resultados.length} PRUEBAS EN VERDE.`)
