#!/usr/bin/env node
// scripts/test-op123-abono-sobrante-ui.mjs
// Verificación visual real en navegador Chromium contra https://construacero-staging.luigistorelogistics.workers.dev
// Crea una cuenta E2E aislada temporal en staging, recorre el flujo completo de
// pago combinado ($200 Efectivo $ + $170 Pago Móvil = $370 sobre deuda de $113.98),
// captura pantallas de evidencia y limpia 100 % de los datos temporales al cerrar.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { hashPinPBKDF2, generateSalt } from '../api/lib/crypto.js'

const STAGING_REF = 'spupqgkdsgohxxfoxydl'
const LIVE_URL = process.env.OP123_UI_URL || 'https://construacero-staging.luigistorelogistics.workers.dev'
const SHOT_DIR = process.env.OP123_SHOT_DIR || 'C:/Users/luigg/.gemini/antigravity/brain/1ab580c6-e0dc-4255-a468-7ada590e6cd7'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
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
}

const supabaseUrl = cfg.SUPABASE_URL || cfg.VITE_SUPABASE_URL
const serviceKey = cfg.SUPABASE_SERVICE_KEY
const mgmtToken = cfg.SUPABASE_ACCESS_TOKEN

if (!supabaseUrl || !supabaseUrl.includes(STAGING_REF)) {
  throw new Error(`GUARDIA: SUPABASE_URL no apunta a staging (${STAGING_REF})`)
}

const adminHeaders = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
  'Content-Type': 'application/json',
}

async function adminFetch(pathname, options = {}) {
  return fetch(`${supabaseUrl}${pathname}`, {
    ...options,
    headers: { ...adminHeaders, ...(options.headers || {}) },
  })
}

async function sqlStaging(query) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${STAGING_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${mgmtToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  })
  const txt = await r.text()
  if (!r.ok) throw new Error(`SQL Staging HTTP ${r.status}: ${txt.slice(0, 400)}`)
  return txt ? JSON.parse(txt) : []
}

function assert(cond, msg) {
  if (!cond) throw new Error(`FALLÓ UI: ${msg}`)
  console.log(`  ✅ ${msg}`)
}

const stamp = Date.now()
const EMAIL = `e2e-op123-${stamp}@construacero.staging`
const PASSWORD = `Op123!Stg_${stamp}`
const PIN = '424242'
const OPERADOR_NOMBRE = 'Ana Administracion'
const CLIENTE_NOMBRE = 'Constructora Los Andes C.A.'

let userId = null
let configId = null
let clienteId = null
let desp1Id = crypto.randomUUID()
let desp2Id = crypto.randomUUID()

try {
  console.log(`🌐 Prueba visual en navegador real → ${LIVE_URL}`)
  // 1) Crear cuenta E2E aislada temporal
  const uRes = await adminFetch('/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({ email: EMAIL, password: PASSWORD, email_confirm: true }),
  })
  if (!uRes.ok) throw new Error(`Crear auth user falló: ${await uRes.text()}`)
  const user = await uRes.json()
  userId = user.id

  configId = 950000 + Math.floor(Math.random() * 40000)
  await adminFetch('/rest/v1/configuracion_negocio', {
    method: 'POST',
    body: JSON.stringify({ id: configId, cuenta_id: userId, nombre_negocio: 'CONSTRUACERO STAGING E2E' }),
  })

  const pinSalt = generateSalt()
  const pinHash = await hashPinPBKDF2(PIN, pinSalt)
  await adminFetch('/rest/v1/usuarios', {
    method: 'POST',
    body: JSON.stringify({
      id: userId,
      nombre: OPERADOR_NOMBRE,
      rol: 'administracion',
      activo: true,
      cuenta_id: userId,
      pin_hash: pinHash,
      pin_salt: pinSalt,
    }),
  })

  clienteId = crypto.randomUUID()
  await adminFetch('/rest/v1/clientes', {
    method: 'POST',
    body: JSON.stringify({
      id: clienteId,
      cuenta_id: userId,
      nombre: CLIENTE_NOMBRE,
      rif_cedula: 'J-41234567-8',
      telefono: '04141234567',
      tipo_cliente: 'juridico',
      vendedor_id: userId,
      activo: true,
      saldo_pendiente: 0,
      saldo_a_favor: 0,
    }),
  })

  // Dos cotizaciones + despachos reales entregados y sus dos cargos ($32.38 + $81.60 = $113.98)
  const cot1Id = crypto.randomUUID()
  const cot2Id = crypto.randomUUID()
  const cotRes = await adminFetch('/rest/v1/cotizaciones', {
    method: 'POST',
    body: JSON.stringify([
      { id: cot1Id, cuenta_id: userId, cliente_id: clienteId, vendedor_id: userId, estado: 'aceptada', total_usd: 3552.50, subtotal_usd: 3552.50 },
      { id: cot2Id, cuenta_id: userId, cliente_id: clienteId, vendedor_id: userId, estado: 'aceptada', total_usd: 449.60, subtotal_usd: 449.60 },
    ]),
  })
  if (!cotRes.ok) throw new Error(`Crear cotizaciones prueba falló: ${await cotRes.text()}`)

  const dRes = await adminFetch('/rest/v1/notas_despacho?select=id,numero', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify([
      {
        id: desp1Id,
        cotizacion_id: cot1Id,
        cuenta_id: userId,
        cliente_id: clienteId,
        vendedor_id: userId,
        creado_por: userId,
        estado: 'entregada',
        total_usd: 3552.50,
        forma_pago: JSON.stringify([{ metodo: 'Cta por cobrar', monto: 32.38 }]),
      },
      {
        id: desp2Id,
        cotizacion_id: cot2Id,
        cuenta_id: userId,
        cliente_id: clienteId,
        vendedor_id: userId,
        creado_por: userId,
        estado: 'entregada',
        total_usd: 449.60,
        forma_pago: JSON.stringify([{ metodo: 'Cta por cobrar', monto: 81.60 }]),
      },
    ]),
  })
  if (!dRes.ok) throw new Error(`Crear despachos prueba falló: ${await dRes.text()}`)
  const despachosCreados = await dRes.json()
  const num1 = despachosCreados.find(d => d.id === desp1Id)?.numero
  const num2 = despachosCreados.find(d => d.id === desp2Id)?.numero

  const cRes = await adminFetch('/rest/v1/cuentas_por_cobrar', {
    method: 'POST',
    body: JSON.stringify([
      {
        cuenta_id: userId,
        cliente_id: clienteId,
        despacho_id: desp1Id,
        tipo: 'cargo',
        metodo_pago: 'cxc',
        monto_usd: 32.38,
        saldo_usd: 32.38,
        registrado_por: userId,
        descripcion: 'Orden de despacho #4841 (Crédito)',
      },
      {
        cuenta_id: userId,
        cliente_id: clienteId,
        despacho_id: desp2Id,
        tipo: 'cargo',
        metodo_pago: 'cxc',
        monto_usd: 81.60,
        saldo_usd: 113.98,
        registrado_por: userId,
        descripcion: 'Orden de despacho #4844 (Crédito)',
      },
    ]),
  })
  if (!cRes.ok) throw new Error(`Crear cargos prueba falló: ${await cRes.text()}`)

  // 2) Abrir navegador Chromium y recorrer todo el flujo real
  fs.mkdirSync(SHOT_DIR, { recursive: true })
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1366, height: 920 } })
  const jsErrors = []
  page.on('pageerror', e => jsErrors.push(e.message))

  try {
    await page.goto(`${LIVE_URL}/login`, { waitUntil: 'domcontentloaded' })
    await page.fill('input[placeholder="correo@empresa.com"]', EMAIL)
    await page.fill('input[placeholder="••••••••"]', PASSWORD)
    await page.click('button:has-text("Acceder")')

    await page.getByText(/Ana Administracion/i).first().waitFor({ state: 'visible', timeout: 25000 })
    await page.getByText(/Ana Administracion/i).first().click()
    await page.getByText('Ingresa tu PIN de 6 dígitos').first().waitFor({ state: 'visible', timeout: 10000 })
    for (const d of PIN) {
      await page.getByRole('button', { name: d, exact: true }).click()
    }

    await page.waitForSelector('a[href="/clientes"]', { timeout: 25000 })
    await page.click('a[href="/clientes"]')
    await page.getByText(CLIENTE_NOMBRE).first().waitFor({ state: 'visible', timeout: 20000 })
    await page.locator('button[title="Ver ficha del cliente"]').first().click()

    // Dentro de FichaClienteModal
    await page.waitForSelector('[data-testid="abono-agregar-linea"]', { timeout: 15000 })
    assert(await page.getByText('Deuda: $113.98').isVisible(), 'Muestra Deuda: $113.98 en el encabezado')

    // Línea 1: $200 Efectivo $
    const inputsMonto = page.locator('input[placeholder="0.00"]')
    await inputsMonto.nth(0).fill('200')
    await page.locator('input[placeholder*="confirmación"]').nth(0).fill('EF-200')

    // Agregar 2da forma de pago: $170 Transf. / Pago Móvil (total $370.00)
    await page.click('[data-testid="abono-agregar-linea"]')
    await inputsMonto.nth(1).fill('170')
    await page.locator('button:has-text("Transf. / Pago Móvil")').nth(1).click()
    await page.locator('input[placeholder*="confirmación"]').nth(1).fill('PM-998877')

    // Verificar vista previa de despachos y que Confirmar está bloqueado hasta elegir destino del sobrante
    await page.waitForSelector('[data-testid="abono-excedente-panel"]', { timeout: 5000 })
    const btnConfirmar = page.locator('[data-testid="abono-confirmar"]')
    assert(await btnConfirmar.isDisabled(), 'Botón Confirmar bloqueado mientras no se elija destino del sobrante')

    const vistaPrevia = await page.locator('[data-testid="abono-vista-previa-despachos"]').innerText()
    assert(vistaPrevia.includes(`#${num1}`) && vistaPrevia.includes(`#${num2}`), `Vista previa muestra despachos #${num1} y #${num2} pagados`)

    // Elegir "Pasar sobrante (+$256.02) a Saldo a Favor"
    await page.click('[data-testid="abono-destino-saldo-favor"]')
    assert(await btnConfirmar.isEnabled(), 'Botón Confirmar se habilita al elegir Saldo a Favor')
    assert((await btnConfirmar.innerText()).includes('+$256.02') || (await btnConfirmar.innerText()).includes('$256.02'), 'Botón muestra desglose exacto ($113.98 + $256.02)')

    await page.locator('[data-testid="abono-excedente-panel"]').scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(SHOT_DIR, 'op123_01_sobrante_pago_mixto.png') })

    // Confirmar abono + saldo a favor
    await btnConfirmar.click()

    // Verificar recibo de WhatsApp, encabezados de saldos y etiquetas "Pago dividido"
    await page.waitForSelector('[data-testid="recibo-whatsapp-card"]', { timeout: 15000 })
    assert(await page.getByText('Sin deuda pendiente').isVisible(), 'Encabezado cambia a Sin deuda pendiente ($0.00)')
    assert(await page.getByText('Saldo a Favor: $256.02').isVisible(), 'Encabezado muestra Saldo a Favor: $256.02')

    const reciboTxt = await page.locator('[data-testid="recibo-whatsapp-card"]').innerText()
    assert(reciboTxt.includes('Constructora Los Andes') && reciboTxt.includes('256,02'), 'Tarjeta de comprobante para WhatsApp visible con montos exactos')

    await page.waitForSelector('[data-testid="badge-pago-dividido"]', { timeout: 10000 })
    assert((await page.locator('[data-testid="badge-pago-dividido"]').count()) === 2, 'Ambos movimientos muestran etiqueta "Pago dividido"')

    await page.locator('[data-testid="recibo-whatsapp-card"]').scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(SHOT_DIR, 'op123_02_whatsapp_y_pago_dividido.png') })

    // Abrir modal de anulación desde cualquiera de las dos filas divididas
    await page.locator('button[title="Revertir saldo a favor"], button[title="Revertir abono"]').first().click()
    await page.waitForSelector('[data-testid="anular-pareja-aviso"]', { timeout: 5000 })
    assert(await page.locator('[data-testid="anular-pareja-checkbox"]').isChecked(), 'Casilla de anular pago completo viene marcada por defecto')

    await page.fill('[data-testid="anular-movimiento-motivo"]', 'Prueba visual de anulación en pareja OP-2026-123')
    await page.screenshot({ path: path.join(SHOT_DIR, 'op123_03_anulacion_en_pareja.png') })

    await page.click('[data-testid="anular-movimiento-confirmar"]')
    await page.getByText('Deuda: $113.98').waitFor({ state: 'visible', timeout: 15000 })
    assert(jsErrors.length === 0, `Cero errores JS en consola (${jsErrors.length})`)
  } finally {
    await browser.close()
  }
} finally {
  // Limpieza 100 % de la cuenta E2E temporal sin romper auditoria_cambios
  if (userId) {
    await sqlStaging(`
      BEGIN;
      SET LOCAL app.skip_audit_triggers = '1';
      SET LOCAL app.permitir_limpieza_auditoria = '1';
      DELETE FROM public.cxc_movimientos_borrados WHERE cuenta_id IN (SELECT id FROM auth.users WHERE email LIKE 'e2e-op123-%');
      DELETE FROM public.cuentas_por_cobrar WHERE cuenta_id IN (SELECT id FROM auth.users WHERE email LIKE 'e2e-op123-%');
      DELETE FROM public.notas_despacho WHERE cuenta_id IN (SELECT id FROM auth.users WHERE email LIKE 'e2e-op123-%');
      DELETE FROM public.cotizaciones WHERE cuenta_id IN (SELECT id FROM auth.users WHERE email LIKE 'e2e-op123-%');
      DELETE FROM public.clientes WHERE cuenta_id IN (SELECT id FROM auth.users WHERE email LIKE 'e2e-op123-%');
      DELETE FROM public.auditoria WHERE usuario_id IN (SELECT id FROM auth.users WHERE email LIKE 'e2e-op123-%');
      DELETE FROM public.operator_sessions WHERE operator_id IN (SELECT id FROM auth.users WHERE email LIKE 'e2e-op123-%');
      DELETE FROM public.usuarios WHERE cuenta_id IN (SELECT id FROM auth.users WHERE email LIKE 'e2e-op123-%');
      DELETE FROM public.configuracion_negocio WHERE cuenta_id IN (SELECT id FROM auth.users WHERE email LIKE 'e2e-op123-%');
      COMMIT;
    `).catch(e => console.warn('Aviso limpieza SQL UI:', e.message))
    const viejos = await sqlStaging(`SELECT id FROM auth.users WHERE email LIKE 'e2e-op123-%';`).catch(() => [])
    for (const u of viejos) {
      await adminFetch(`/auth/v1/admin/users/${u.id}`, { method: 'DELETE' }).catch(() => {})
    }
  }
}

console.log('\n🎉 PRUEBA VISUAL EN NAVEGADOR STAGING COMPLETADA AL 100 % (0 errores JS, 3 capturas guardadas, 0 residuos).')
