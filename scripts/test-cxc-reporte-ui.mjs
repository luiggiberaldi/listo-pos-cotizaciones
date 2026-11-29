#!/usr/bin/env node
/**
 * Smoke de UI — Reporte Crédito/CxC (Lote ERP) contra STAGING.
 *
 * Qué verifica: que la pestaña Crédito de Reportes muestre cifras REALES
 * (saldo inicial, cargos, abonos, cuadre de movimientos y movimientos del
 * período) usando datos de prueba con montos conocidos, entrando por la
 * interfaz real (login → operador con PIN → Reportes → Crédito).
 *
 * Seguridad de entornos:
 *  - Solo corre contra el proyecto de staging (guardia de ref `spup…`).
 *  - Crea una cuenta E2E temporal y fixtures propios; TODO se elimina al final.
 *  - Los secretos viven en `construacero-staging/.env` y `.dev.vars`; este
 *    script los lee pero nunca los imprime.
 *
 * Uso:  node scripts/test-cxc-reporte-ui.mjs
 * Requiere el entorno de staging levantado (vite 5173 + worker 8787).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { hashPinPBKDF2, generateSalt } from '../api/lib/crypto.js'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const stagingRoot = path.join(repoRoot, 'construacero-staging')
const FRONTEND = process.env.CXC_UI_FRONTEND || 'http://localhost:5173'
const WORKER = process.env.CXC_UI_WORKER || 'http://127.0.0.1:8787'
const STAGING_REF = 'spupqgkdsgohxxfoxydl'
const SHOT_DIR = path.join(repoRoot, 'tmp', 'cxc-reporte-ui')

// PIN de 6 dígitos del operador de prueba (rol jefe → PIN de 6).
const PIN = '424242'

function parseEnvFile(filePath) {
  const values = {}
  if (!fs.existsSync(filePath)) return values
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/)
    if (match) values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  return values
}

const config = {
  ...parseEnvFile(path.join(stagingRoot, '.env')),
  ...parseEnvFile(path.join(stagingRoot, '.dev.vars')),
}
const supabaseUrl = config.SUPABASE_URL || config.VITE_SUPABASE_URL
const anonKey = config.SUPABASE_ANON_KEY || config.VITE_SUPABASE_ANON_KEY
const serviceKey = config.SUPABASE_SERVICE_KEY

if (!supabaseUrl || !supabaseUrl.includes(STAGING_REF)) {
  throw new Error(`Guardia de entorno: se esperaba la URL de staging (${STAGING_REF}). Obtenida: ${supabaseUrl || '(vacía)'}`)
}
if (!serviceKey) throw new Error('Falta SUPABASE_SERVICE_KEY en construacero-staging/.dev.vars')
if (!anonKey) throw new Error('Falta VITE_SUPABASE_ANON_KEY en construacero-staging/.env')

// ─── Helpers de API (solo staging) ──────────────────────────────────────────
const adminHeaders = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
  'Content-Type': 'application/json',
}

async function adminFetch(pathname, options = {}) {
  return fetch(`${supabaseUrl}${pathname}`, { ...options, headers: { ...adminHeaders, ...(options.headers || {}) } })
}

async function assertOk(response, label) {
  if (!response.ok) {
    const body = await response.text()
    let detalle = body
    try {
      const parsed = JSON.parse(body)
      detalle = `${parsed.message || ''} ${parsed.details || ''} ${parsed.hint || ''}`.trim()
    } catch { /* cuerpo no-JSON */ }
    throw new Error(`${label}: HTTP ${response.status} — ${detalle.slice(0, 700)}`)
  }
  return response.json ? response.json() : null
}

function assert(condicion, mensaje) {
  if (!condicion) throw new Error(`ASSERTION FAILED: ${mensaje}`)
  console.log(`  ✓ ${mensaje}`)
}

// ─── Fixtures con montos conocidos ──────────────────────────────────────────
// OP-2026-114: la pestaña "Por cobrar" abre en "Todas las deudas" (deuda al día
// de hoy + cobros de los últimos 30 días). Las fechas son RELATIVAS a hoy para
// que la prueba no caduque (antes estaban fijas en septiembre/octubre de 2026).
//   Deuda vieja (hace 70 días, venció hace 55): $120 − pago $10 .. $110.00 → debe verse sin tocar fechas
//   Notas de los últimos 30 días: $100 + $50 .................... $150.00
//   Pagos de los últimos 30 días: $30 (efectivo $) .............. $30.00
//   Deuda al final:  110 + 150 − 30 ............................. $230.00
//   (cada pago se aplica primero a la nota más vieja: tras el pago de $30 la nota vieja aún debe $80 → VENCIDA)
const hoyCaracas = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas' }).format(new Date())
const haceDias = dias => {
  const [a, m, d] = hoyCaracas.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1, d - dias)).toISOString().slice(0, 10)
}
const EMAIL = `test-cxc-ui-${Date.now()}@construacero.test`
const PASSWORD = `CxcUi-${Math.random().toString(36).slice(2, 10)}-${Date.now() % 10000}`
const OPERADOR_NOMBRE = 'TEST CXC UI JEFE'

const MOVIMIENTOS = [
  { tipo: 'cargo', monto_usd: 120, creado_en: `${haceDias(70)}T10:00:00-04:00`, fecha_vencimiento: haceDias(55), descripcion: 'TEST CXC UI nota vieja' },
  { tipo: 'abono', monto_usd: 10, creado_en: `${haceDias(65)}T10:00:00-04:00`, descripcion: 'TEST CXC UI pago viejo', forma_pago_abono: '[{"metodo":"Efectivo $","monto":10}]' },
  { tipo: 'cargo', monto_usd: 100, creado_en: `${haceDias(10)}T10:00:00-04:00`, fecha_vencimiento: haceDias(-20), descripcion: 'TEST CXC UI nota reciente 1' },
  { tipo: 'cargo', monto_usd: 50, creado_en: `${haceDias(5)}T10:00:00-04:00`, fecha_vencimiento: haceDias(-25), descripcion: 'TEST CXC UI nota reciente 2' },
  { tipo: 'abono', monto_usd: 30, creado_en: `${haceDias(3)}T10:00:00-04:00`, descripcion: 'TEST CXC UI pago reciente', forma_pago_abono: '[{"metodo":"Efectivo $","monto":30}]' },
]

const estado = { userId: null, usuarioId: null, clienteId: null, movimientoIds: [], configId: null }

async function provisionar() {
  // 1) Cuenta E2E temporal (se elimina al final).
  const userResp = await adminFetch('/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({ email: EMAIL, password: PASSWORD, email_confirm: true }),
  })
  const user = await assertOk(userResp, 'Crear cuenta E2E temporal')
  estado.userId = user.id
  console.log(`  · Cuenta E2E creada (${EMAIL.split('@')[0]}…)`)

  // 2) Configuración de la cuenta E2E con id explícito: el trigger
  //    trg_crear_config_usuario inserta configuracion_negocio sin id y la
  //    secuencia de esa tabla está desincronizada en staging (id=1 ya existe).
  //    Con la fila ya creada, el ON CONFLICT (cuenta_id) del trigger la salta.
  estado.configId = 900000 + Math.floor(Math.random() * 90000)
  const configResp = await adminFetch('/rest/v1/configuracion_negocio?select=id', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ id: estado.configId, cuenta_id: estado.userId, nombre_negocio: 'TEST CXC UI' }),
  })
  await assertOk(configResp, 'Crear configuración de la cuenta E2E')

  // 3) Operador de prueba (rol jefe, con PIN) — el modelo real de acceso:
  //    login con cuenta → elegir operador → PIN.
  const pinSalt = generateSalt()
  const pinHash = await hashPinPBKDF2(PIN, pinSalt)
  const usuarioResp = await adminFetch('/rest/v1/usuarios?select=id', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      id: estado.userId,
      nombre: OPERADOR_NOMBRE,
      rol: 'jefe',
      activo: true,
      cuenta_id: estado.userId,
      pin_hash: pinHash,
      pin_salt: pinSalt,
    }),
  })
  const [usuario] = await assertOk(usuarioResp, 'Crear operador de prueba (jefe + PIN)')
  estado.usuarioId = usuario.id

  // 4) Cliente de prueba con saldo coherente ($230).
  const clienteResp = await adminFetch('/rest/v1/clientes?select=id', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      nombre: 'TEST CXC UI',
      rif_cedula: 'V-00000000',
      telefono: '',
      saldo_pendiente: 230,
      activo: true,
      vendedor_id: estado.usuarioId,
      cuenta_id: estado.userId,
    }),
  })
  const [cliente] = await assertOk(clienteResp, 'Crear cliente TEST CXC UI')
  estado.clienteId = cliente.id

  // 5) Movimientos del libro CxC (deuda vieja + últimos 30 días).
  const movResp = await adminFetch('/rest/v1/cuentas_por_cobrar?select=id', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(MOVIMIENTOS.map(m => ({
      cliente_id: estado.clienteId,
      registrado_por: estado.usuarioId,
      tipo: m.tipo,
      monto_usd: m.monto_usd,
      saldo_usd: m.monto_usd,
      creado_en: m.creado_en,
      descripcion: m.descripcion,
      forma_pago_abono: m.forma_pago_abono || null,
      fecha_vencimiento: m.fecha_vencimiento || null,
      metodo_pago: 'cxc',
    }))),
  })
  const movs = await assertOk(movResp, 'Crear movimientos CxC de prueba')
  estado.movimientoIds = movs.map(m => m.id)
  console.log(`  · Fixtures listos: 1 operador + 1 cliente + ${movs.length} movimientos`)
}

async function limpiar() {
  if (estado.movimientoIds.length) {
    await adminFetch(`/rest/v1/cuentas_por_cobrar?id=in.(${estado.movimientoIds.join(',')})`, { method: 'DELETE' }).catch(() => {})
  }
  if (estado.clienteId) {
    await adminFetch(`/rest/v1/clientes?id=eq.${estado.clienteId}`, { method: 'DELETE' }).catch(() => {})
  }
  if (estado.usuarioId) {
    await adminFetch(`/rest/v1/usuarios?id=eq.${estado.usuarioId}`, { method: 'DELETE' }).catch(() => {})
  }
  if (estado.configId) {
    await adminFetch(`/rest/v1/configuracion_negocio?id=eq.${estado.configId}`, { method: 'DELETE' }).catch(() => {})
  }
  if (estado.userId) {
    await adminFetch(`/auth/v1/admin/users/${estado.userId}`, { method: 'DELETE' }).catch(() => {})
  }
  console.log('· Limpieza completada (fixtures y cuenta E2E eliminados)')
}

// ─── Diagnóstico: ¿la cuenta E2E ve sus fixtures por REST? ─────────────────
async function verificarVisibilidadRest() {
  const tokenResp = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  })
  const token = await assertOk(tokenResp, 'Login REST como cuenta E2E')

  const contar = async (headers, etiqueta) => {
    for (const tabla of ['clientes', 'cuentas_por_cobrar']) {
      const resp = await fetch(`${supabaseUrl}/rest/v1/${tabla}?select=id`, { headers: { apikey: anonKey, Authorization: `Bearer ${token.access_token}`, ...headers } })
      const filas = await resp.json()
      console.log(`  · REST ${tabla} (${etiqueta}): HTTP ${resp.status}, ${Array.isArray(filas) ? filas.length : JSON.stringify(filas).slice(0, 160)} fila(s)`)
    }
  }

  await contar({}, 'sin operador')

  // Sesión de operador real vía el Worker (mismo camino que la interfaz).
  const sesionResp = await fetch(`${WORKER}/api/auth/switch-operator`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ operator_id: estado.userId, pin: PIN }),
  })
  const sesion = await assertOk(sesionResp, 'Abrir sesión de operador (jefe) vía Worker')
  const sesionToken = sesion.operatorSession?.token || sesion.token
  if (sesionToken) {
    await contar({ 'X-Operator-Id': estado.userId, 'X-Operator-Session': sesionToken }, 'operador jefe')
  } else {
    console.log('  · Sesión de operador sin token reconocido; se omite esa variante del diagnóstico')
  }
}

// ─── Recorrido por la interfaz real ─────────────────────────────────────────
async function verificarUI() {
  fs.mkdirSync(SHOT_DIR, { recursive: true })
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } })
  const errores = []
  page.on('pageerror', error => errores.push(error.message))

  try {
    // 1) Login con la cuenta E2E.
    await page.goto(`${FRONTEND}/login`, { waitUntil: 'domcontentloaded' })
    await page.fill('input[placeholder="correo@empresa.com"]', EMAIL)
    await page.fill('input[placeholder="••••••••"]', PASSWORD)
    await page.click('button:has-text("Acceder")')
    // La pantalla de operadores cambió de diseño (en escritorio dice "¿Quién está operando?"); se espera al operador de prueba.
    await page.getByText(new RegExp(OPERADOR_NOMBRE.replace(/ /g, '[ ]+'), 'i')).first().waitFor({ state: 'visible', timeout: 20000 })

    // 2) Operador de prueba → PIN (el camino real de cualquier operador).
    // El nombre se muestra con CSS capitalize; comparar sin distinguir mayúsculas.
    await page.getByText(new RegExp(OPERADOR_NOMBRE.replace(/ /g, '\\s+'), 'i')).first().click()
    await page.getByText('Ingresa tu PIN de 6 dígitos').first().waitFor({ state: 'visible', timeout: 10000 })
    // Teclado numérico del modal (el input real está oculto); al completar los
    // 6 dígitos el modal se envía solo.
    for (const digito of PIN) {
      await page.getByRole('button', { name: digito, exact: true }).click()
    }
    await page.waitForSelector('a[href="/reportes"]', { timeout: 20000 })

    // 3) Reportes → pestaña "Por cobrar" (OP-2026-114: abre en "Todas las deudas").
    await page.click('a[href="/reportes"]')
    await page.waitForSelector('button:has-text("Por cobrar")', { timeout: 20000 })
    await page.click('button:has-text("Por cobrar")')
    await page.waitForSelector('text=Cuadre contable', { timeout: 30000 })
    await page.waitForTimeout(800)

    const texto = (await page.locator('body').innerText()).replace(/\u00a0/g, ' ')

    // 4) Filtro de fábrica y cifras esperadas (ver MOVIMIENTOS arriba), sin tocar fechas.
    assert(/qu[eé] quieres ver/i.test(texto), 'Selector "Qué quieres ver" visible')
    assert(texto.includes('Todas las deudas al'), 'Abre en "Todas las deudas" sin tocar fechas')
    assert(!texto.includes('Corte viernes') && !texto.includes('Sábado'), 'Sin botones "Sábado" ni "Corte viernes–jueves" en esta pestaña')
    // Fase 2: solo 3 números a la vista.
    assert(/Te deben\s+\$230\.00\s+1 cliente/.test(texto), 'Tarjeta "Te deben" $230.00 · 1 cliente (incluye la deuda vieja)')
    assert(/Vencido\s+\$80\.00\s+1 cliente · 1 nota/.test(texto), 'Tarjeta "Vencido" $80.00 · 1 cliente · 1 nota')
    assert(/Cobrado\s+\$30\.00\s+Últimos 30 días/.test(texto), 'Tarjeta "Cobrado" $30.00 · últimos 30 días')
    for (const vieja of ['Notas a crédito', 'Pagos aplicados', 'Saldo a favor actual', 'te deben $']) {
      assert(!texto.includes(vieja), `Ya no se muestra "${vieja}"`)
    }
    assert(texto.includes('✓ Cuadra con el saldo de cada cliente'), 'Cuadre plegado con su estado visible: cuadra')
    assert(!texto.includes('deuda al final $230.00'), 'El detalle del cuadre está plegado (no estorba)')
    await page.click('summary:has-text("Cuadre contable")')
    const textoCuadre = (await page.locator('body').innerText()).replace(/\u00a0/g, ' ')
    assert(textoCuadre.includes('Deuda al inicio $110.00'), 'Cuadre: deuda al inicio $110.00 (nota vieja $120 − pago $10)')
    assert(textoCuadre.includes('notas $150.00'), 'Cuadre: notas $150.00 ($100 + $50 en los últimos 30 días)')
    assert(textoCuadre.includes('pagos $30.00'), 'Cuadre: pagos $30.00')
    assert(textoCuadre.includes('deuda al final $230.00'), 'Cuadre: deuda al final $230.00')
    // Fase 3: solo dos vistas (Resumen y Clientes).
    assert(texto.includes('Clientes (1)'), 'Vista Clientes muestra 1 cliente')
    for (const vieja of ['Alertas (', 'Movimientos (', 'Proveedores (']) {
      assert(!texto.includes(vieja), `Ya no existe la sub-pestaña "${vieja.replace(' (', '')}"`)
    }
    for (const jerga of ['ledger', 'CxC al cierre', 'Neto:', 'Saldo inicial (deuda)']) {
      assert(!texto.includes(jerga), `Ya no aparece "${jerga}"`)
    }

    // Un solo botón de PDF con menú Resumen / Detallado.
    await page.click('button[aria-label="Reporte PDF de cobranza"]')
    const menu = (await page.locator('[role="menu"]').innerText()).replace(/\u00a0/g, ' ')
    assert(/Resumen/i.test(menu) && /Detallado/i.test(menu) && /Descargar/i.test(menu) && /Imprimir/i.test(menu), 'Menú PDF con Resumen y Detallado (Descargar / Imprimir)')
    await page.keyboard.press('Escape')
    await page.click('button[aria-label="Cerrar menú"]').catch(() => {})

    await page.screenshot({ path: path.join(SHOT_DIR, '01-reporte-cxc-resumen.png'), fullPage: true })

    // 5) La tarjeta "Vencido" abre la lista con "Solo vencidos" activo.
    await page.click('button[aria-label="Ver notas vencidas"]')
    await page.waitForSelector('text=Clientes que deben', { timeout: 10000 })
    const filtro = page.locator('button[aria-pressed]', { hasText: 'Solo vencidos' })
    assert((await filtro.getAttribute('aria-pressed')) === 'true', 'La tarjeta Vencido abre la lista con "Solo vencidos" activo')
    assert((await filtro.innerText()).includes('(1)'), 'Filtro "Solo vencidos (1)"')
    const textoCli = (await page.locator('body').innerText()).replace(/\u00a0/g, ' ')
    assert(textoCli.includes('TEST CXC UI'), 'Lista: aparece el cliente de prueba (vencido)')
    assert(textoCli.includes('Vencido hace 55 días'), 'Lista: la deuda vieja sale VENCIDA (semáforo único)')
    assert(!/\bRiesgo\b/.test(textoCli), 'Lista: no existe la columna "Riesgo"')
    const columnas = (await page.locator('table thead th:not(:has(.sr-only))').allInnerTexts()).map(t => t.trim()).filter(Boolean) // sin la columna de la flecha
    assert(JSON.stringify(columnas.map(c => c.toUpperCase())) === JSON.stringify(['CLIENTE', 'VENDEDOR', 'DEBE', 'ESTADO']), `Lista: 4 columnas Cliente · Vendedor · Debe · Estado (vio: ${columnas.join(' · ')})`)
    assert(textoCli.includes('$230.00'), 'Lista: debe $230.00')
    await page.screenshot({ path: path.join(SHOT_DIR, '02-reporte-cxc-lista.png'), fullPage: true })

    // 6) Al tocar el cliente se ven sus notas por cobrar y sus movimientos (reemplaza la pestaña Movimientos).
    await page.locator('table button[aria-expanded]', { hasText: 'TEST CXC UI' }).click()
    await page.locator('table').getByText('Notas por cobrar').waitFor({ timeout: 10000 }) // la copia del celular está oculta en pantalla grande
    const textoDet = (await page.locator('body').innerText()).replace(/\u00a0/g, ' ')
    assert(/Debía al inicio \$110\.00/.test(textoDet) && /Notas \$150\.00/.test(textoDet) && /Pagos \$30\.00/.test(textoDet) && /Debe \$230\.00/.test(textoDet),
      'Detalle: debía al inicio $110.00 · notas $150.00 · pagos $30.00 · debe $230.00')
    assert(/Notas por cobrar \(3\)/i.test(textoDet), 'Detalle: 3 notas por cobrar (vieja $80 + $100 + $50 tras repartir los pagos)')
    assert(/Movimientos de los últimos 30 días \(3\)/i.test(textoDet), 'Detalle: 3 movimientos de los últimos 30 días')
    assert(textoDet.includes('+$100.00') && textoDet.includes('+$50.00') && textoDet.includes('−$30.00'), 'Detalle: movimientos +$100.00 / +$50.00 / −$30.00')
    assert(!textoDet.includes('+$120.00'), 'Detalle: la nota vieja (fuera de los 30 días) no sale como movimiento')
    await page.screenshot({ path: path.join(SHOT_DIR, '03-reporte-cxc-detalle-cliente.png'), fullPage: true })

    // 7) Quitar el filtro devuelve la lista completa.
    await filtro.click()
    assert((await filtro.getAttribute('aria-pressed')) === 'false', 'El filtro "Solo vencidos" se puede quitar')

    // 8) Celular (375 px): tarjetas en vez de tabla; al tocar el cliente se abre su detalle.
    await page.setViewportSize({ width: 375, height: 812 })
    await page.reload({ waitUntil: 'networkidle' }) // como un teléfono de verdad (sin menú lateral abierto)
    if (!(await page.getByRole('button', { name: /^Clientes \(1\)$/ }).isVisible().catch(() => false))) {
      await page.getByRole('button', { name: /Cobrar/ }).first().click()
    }
    await page.getByRole('button', { name: /^Clientes \(1\)$/ }).click()
    const tarjeta = page.locator('article button[aria-expanded]', { hasText: 'TEST CXC UI' })
    await tarjeta.waitFor({ timeout: 10000 })
    assert(!(await page.locator('table').isVisible()), 'Celular: la tabla se oculta y se ven tarjetas')
    if ((await tarjeta.getAttribute('aria-expanded')) !== 'true') await tarjeta.click()
    await page.locator('article').getByText('Notas por cobrar').waitFor({ timeout: 10000 })
    assert((await tarjeta.getAttribute('aria-expanded')) === 'true', 'Celular: la tarjeta del cliente abre su detalle')
    const anchoPagina = await page.evaluate(() => document.documentElement.scrollWidth)
    assert(anchoPagina <= 375 + 1, `Celular: nada se sale de la pantalla a lo ancho (ancho ${anchoPagina} px)`)
    await tarjeta.scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(SHOT_DIR, '04-reporte-cxc-celular.png') })
    await page.setViewportSize({ width: 1366, height: 900 })

    if (errores.length) throw new Error(`Errores de consola en la página: ${errores.join(' | ')}`)
    console.log(`\nOK — verificación de UI del reporte Por cobrar superada. Evidencia en ${path.relative(repoRoot, SHOT_DIR)}/`)
  } catch (error) {
    // Diagnóstico para ver exactamente qué mostraba la pantalla al fallar.
    try {
      await page.screenshot({ path: path.join(SHOT_DIR, 'fallo.png'), fullPage: true })
      const textoFallo = (await page.locator('body').innerText()).replace(/\u00a0/g, ' ')
      console.error(`URL al fallar: ${page.url()}`)
      console.error(`Texto en pantalla (inicio):\n${textoFallo.slice(0, 1600)}`)
      if (errores.length) console.error(`Errores de consola: ${errores.join(' | ')}`)
    } catch { /* sin diagnóstico posible */ }
    throw error
  } finally {
    await browser.close()
  }
}

// ─── Main ───────────────────────────────────────────────────────────────────
try {
  console.log(`Smoke UI reporte Crédito/CxC → staging (${STAGING_REF}) vía ${FRONTEND}`)
  await provisionar()
  await verificarVisibilidadRest()
  await verificarUI()
} catch (error) {
  console.error(`\nFALLO: ${error.message}`)
  process.exitCode = 1
} finally {
  await limpiar()
}
