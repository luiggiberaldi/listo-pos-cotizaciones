// api/handlers/__tests__/precioPersonalizadoOp139.test.js
// Pruebas OP-2026-139: llavero de permisos en EMPRESA, precios personalizados y alerta bajo costo sin exponer costo_usd.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../../lib/auth.js', () => ({
  verifyAuth: vi.fn(),
  validateOperator: vi.fn(),
  verifyAdminRole: vi.fn().mockResolvedValue(false),
  SUPER_ADMIN_UUID: '00000000-0000-0000-0000-000000000000',
}))

vi.mock('../../lib/audit.js', () => ({
  registrarAuditoria: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../../lib/notificarPush.js', () => ({
  avisarDespacho: vi.fn().mockResolvedValue(undefined),
}))

import { verifyAuth, validateOperator } from '../../lib/auth.js'
import {
  puedeEditarPrecios,
  handleGuardarCotizacion,
  handleRevisarPreciosCotizacion,
} from '../cotizaciones.js'

const CUENTA_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OP_EMPRESA_ID = '11111111-1111-4111-8111-111111111111'
const OP_VEND_ID = '22222222-2222-4222-8222-222222222222'
const PROD_ID = '33333333-3333-4333-8333-333333333333'
const COT_ID = '44444444-4444-4444-8444-444444444444'

const ENV = {
  SUPABASE_URL: 'http://supabase.test.invalid',
  SUPABASE_SERVICE_KEY: 'test-service-key',
}

function okJson(data, status = 200) {
  return { ok: true, status, json: async () => data, text: async () => JSON.stringify(data) }
}

describe('OP-2026-139 — Permisos en EMPRESA y precios personalizados', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => vi.unstubAllGlobals())

  it('puedeEditarPrecios devuelve true para Jefe y Desarrollador de fábrica, o si editar_precios_cotizacion está encendido', () => {
    expect(puedeEditarPrecios({ rol: 'jefe', permisos: {} })).toBe(true)
    expect(puedeEditarPrecios({ rol: 'jefe', permisos: null })).toBe(true)
    expect(puedeEditarPrecios({ rol: 'desarrollador', permisos: {} })).toBe(true)
    expect(puedeEditarPrecios({ rol: 'desarrollador', permisos: null })).toBe(true)
    expect(puedeEditarPrecios({ rol: 'vendedor_sin_comision', permisos: { editar_precios_cotizacion: true } })).toBe(true)
    expect(puedeEditarPrecios({ rol: 'vendedor_sin_comision', permisos: {} })).toBe(false)
    expect(puedeEditarPrecios({ rol: 'vendedor', permisos: null })).toBe(false)
    expect(puedeEditarPrecios({ rol: 'administracion', permisos: {} })).toBe(false)
    expect(puedeEditarPrecios(null)).toBe(false)
  })

  it('G1: vendedor sin permiso recibe 403 al intentar guardar un precio personalizado', async () => {
    verifyAuth.mockResolvedValue({
      id: CUENTA_ID,
      operator_id: OP_VEND_ID,
      operador: { id: OP_VEND_ID, nombre: 'Carlos', rol: 'vendedor', permisos: {} },
    })
    const req = new Request('https://app.test/api/cotizaciones/guardar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        headerData: { cliente_id: CUENTA_ID },
        items: [{ producto_id: PROD_ID, nombre_snap: 'Alambre', cantidad: 1, precio_unit_usd: 1.5, precio_personalizado: true, precio_lista_usd: 1.79 }],
      }),
    })
    const res = await handleGuardarCotizacion(req, ENV)
    expect(res.status).toBe(403)
  })

  it('EMPRESA con permiso guarda precio_personalizado y precio_lista_usd correctamente', async () => {
    verifyAuth.mockResolvedValue({
      id: CUENTA_ID,
      operator_id: OP_EMPRESA_ID,
      operador: { id: OP_EMPRESA_ID, nombre: 'EMPRESA', rol: 'vendedor_sin_comision', permisos: { editar_precios_cotizacion: true } },
    })

    let insertedItems = null
    vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
      const u = String(url)
      if (u.includes('/rest/v1/cotizaciones') && opts.method === 'POST') return okJson([{ id: COT_ID }], 201)
      if (u.includes('/rest/v1/cotizacion_items') && opts.method === 'POST') {
        insertedItems = JSON.parse(opts.body)
        return okJson(insertedItems, 201)
      }
      return okJson([])
    }))

    const req = new Request('https://app.test/api/cotizaciones/guardar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        headerData: { cliente_id: CUENTA_ID },
        items: [{ producto_id: PROD_ID, nombre_snap: 'Alambre', cantidad: 2, precio_unit_usd: 1.5, precio_personalizado: true, precio_lista_usd: 1.79 }],
      }),
    })
    const res = await handleGuardarCotizacion(req, ENV)
    expect(res.status).toBe(200)
    expect(insertedItems[0].precio_personalizado).toBe(true)
    expect(insertedItems[0].precio_lista_usd).toBe(1.79)
    expect(insertedItems[0].precio_unit_usd).toBe(1.5)
  })

  it('G2: /api/cotizaciones/revisar-precios detecta bajo costo sin exponer costo_usd y bloquea a usuarios sin permiso', async () => {
    validateOperator.mockResolvedValueOnce({
      user: { id: CUENTA_ID, operator_id: OP_VEND_ID },
      operador: { id: OP_VEND_ID, nombre: 'Carlos', rol: 'vendedor', permisos: {} },
      headers: { apikey: 'k', Authorization: 'Bearer k' },
    })
    const resDenied = await handleRevisarPreciosCotizacion(new Request('https://app.test/api/cotizaciones/revisar-precios', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ producto_id: PROD_ID, precio_unit_usd: 1.2 }] }),
    }), ENV)
    expect(resDenied.status).toBe(403)

    validateOperator.mockResolvedValueOnce({
      user: { id: CUENTA_ID, operator_id: OP_EMPRESA_ID },
      operador: { id: OP_EMPRESA_ID, nombre: 'EMPRESA', rol: 'vendedor_sin_comision', permisos: { editar_precios_cotizacion: true } },
      headers: { apikey: 'k', Authorization: 'Bearer k' },
    })
    vi.stubGlobal('fetch', vi.fn(async () => okJson([{ id: PROD_ID, costo_usd: 1.5 }])))

    const resOk = await handleRevisarPreciosCotizacion(new Request('https://app.test/api/cotizaciones/revisar-precios', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ producto_id: PROD_ID, precio_unit_usd: 1.2 }] }),
    }), ENV)
    const body = await resOk.json()
    expect(resOk.status).toBe(200)
    expect(body).toEqual({ bajo_costo_ids: [PROD_ID] })
    expect(JSON.stringify(body)).not.toContain('costo_usd')
    expect(JSON.stringify(body)).not.toContain('1.5')
  })
})
