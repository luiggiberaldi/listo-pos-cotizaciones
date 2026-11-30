// api/handlers/__tests__/abonoSobranteCxcOp123.test.js
// OP-2026-123: Arnés del servidor para abonos con sobrante a saldo a favor,
// vuelto entregado, guardarraíles G1/G3/G6/G7 y anulación en pareja.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handleRegistrarAbono, handleRevertirAbono } from '../cxc.js'
import { validateOperator } from '../../lib/auth.js'
import { registrarAuditoria } from '../../lib/audit.js'

vi.mock('../../lib/auth.js', () => ({
  SUPER_ADMIN_UUID: '00000000-0000-0000-0000-000000000000',
  validateOperator: vi.fn(),
}))
vi.mock('../../lib/audit.js', () => ({ registrarAuditoria: vi.fn(async () => null) }))
vi.mock('../../lib/cxcUtils.js', () => ({ recalcularSaldoPendienteCliente: vi.fn(async () => null) }))

const ACCOUNT = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa'
const CLIENTE = 'cccccccc-3333-4333-8333-cccccccccccc'
const OPERADOR = 'eeeeeeee-5555-4555-8555-eeeeeeeeeeee'
const MOV_ID = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'
const GRUPO_ID = 'dddddddd-4444-4444-8444-dddddddddddd'
const ENV = { SUPABASE_URL: 'https://cxc.test.invalid', SUPABASE_SERVICE_KEY: 'test' }
const headers = { apikey: 'service-test', Authorization: 'Bearer service-test', 'Content-Type': 'application/json' }
const jsonResponse = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

const reqAbono = (body) => new Request('https://worker.test.invalid/api/cxc/abono', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})
const reqRevertir = (body) => new Request('https://worker.test.invalid/api/cxc/revertir-abono', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

let fetchMock

beforeEach(() => {
  validateOperator.mockResolvedValue({
    user: { id: ACCOUNT, operator_id: OPERADOR },
    operador: { id: OPERADOR, nombre: 'Ana Admin', rol: 'administracion', cuenta_id: ACCOUNT },
    headers, ip: '127.0.0.1',
  })
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('OP-2026-123 · handleRegistrarAbono con sobrante a Saldo a Favor', () => {
  it('envía excedente_a_favor y forma_pago_excedente dentro de p_meta y devuelve ambos IDs', async () => {
    let enviado = null
    fetchMock.mockImplementation(async (url, init = {}) => {
      if (String(url).includes('/rpc/cxc_registrar_abono_atomico')) {
        enviado = JSON.parse(init.body)
        return jsonResponse({
          id: MOV_ID,
          credito_id: 'ffffffff-6666-4666-8666-ffffffffffff',
          pago_grupo_id: GRUPO_ID,
          nuevo_saldo: 0,
          nuevo_saldo_favor: 256.02,
          idempotent: false,
        })
      }
      return jsonResponse([])
    })

    const r = await handleRegistrarAbono(reqAbono({
      clienteId: CLIENTE,
      monto: 113.98,
      formaPago: JSON.stringify([{ metodo: 'Zelle', monto: 113.98, referencia: 'Z-370' }]),
      excedenteAFavor: 256.02,
      formaPagoExcedente: JSON.stringify([{ metodo: 'Zelle', monto: 256.02, referencia: 'Z-370' }]),
      descripcionExcedente: 'Sobrante de Zelle $370',
      idempotencyKey: 'idem-370',
    }), ENV)

    expect(r.status).toBe(200)
    const body = await r.json()
    expect(body).toEqual({
      id: MOV_ID,
      creditoId: 'ffffffff-6666-4666-8666-ffffffffffff',
      pagoGrupoId: GRUPO_ID,
      nuevoSaldo: 0,
      nuevoSaldoFavor: 256.02,
    })
    expect(enviado.p_monto).toBe(113.98)
    expect(enviado.p_meta).toMatchObject({
      excedente_a_favor: 256.02,
      descripcion_excedente: 'Sobrante de Zelle $370',
    })
  })

  it('rechaza con 400 (G3) si se intenta enviar sobrante a saldo a favor usando Cruce o Ajuste', async () => {
    const r = await handleRegistrarAbono(reqAbono({
      clienteId: CLIENTE,
      monto: 113.98,
      formaPago: JSON.stringify([{ metodo: 'Cruce', monto: 113.98 }]),
      excedenteAFavor: 50,
      formaPagoExcedente: JSON.stringify([{ metodo: 'Cruce', monto: 50 }]),
    }), ENV)

    expect(r.status).toBe(400)
    const body = await r.json()
    expect(body.code).toBe('EXCEDENTE_NO_MONETARIO')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(registrarAuditoria).toHaveBeenCalledWith(
      ENV, headers, expect.objectContaining({ accion: 'ABONO_RECHAZADO' }),
    )
  })

  it('rechaza si el detalle de pago del sobrante no suma el excedente declarado (G4)', async () => {
    const r = await handleRegistrarAbono(reqAbono({
      clienteId: CLIENTE,
      monto: 113.98,
      formaPago: JSON.stringify([{ metodo: 'Zelle', monto: 113.98 }]),
      excedenteAFavor: 256.02,
      formaPagoExcedente: JSON.stringify([{ metodo: 'Zelle', monto: 100 }]),
    }), ENV)
    expect(r.status).toBe(400)
    expect((await r.json()).error).toContain('el sobrante a favor es de $256.02')
  })

  it('traduce DEUDA_CAMBIO_REINTENTAR (G1) a un mensaje 409 claro en español', async () => {
    fetchMock.mockImplementation(async () => new Response(
      JSON.stringify({ code: 'P0001', message: 'DEUDA_CAMBIO_REINTENTAR:81.60' }),
      { status: 400 },
    ))
    const r = await handleRegistrarAbono(reqAbono({
      clienteId: CLIENTE,
      monto: 113.98,
      formaPago: 'Zelle',
      excedenteAFavor: 256.02,
      formaPagoExcedente: 'Zelle',
    }), ENV)
    expect(r.status).toBe(409)
    const body = await r.json()
    expect(body.code).toBe('DEUDA_CAMBIO_REINTENTAR')
    expect(body.deuda).toBe(81.6)
  })
})

describe('OP-2026-123 · handleRevertirAbono (anulación en pareja)', () => {
  it('llama a cxc_anular_pago_dividido cuando anularPareja=true y devuelve saldos actualizados', async () => {
    let urlLlamada = ''
    fetchMock.mockImplementation(async (url) => {
      urlLlamada = String(url)
      return jsonResponse({
        ok: true,
        anulado_pareja: true,
        monto: 370,
        monto_abono: 113.98,
        monto_credito: 256.02,
        nuevo_saldo_pendiente: 113.98,
        nuevo_saldo_favor: 0,
      })
    })

    const r = await handleRevertirAbono(reqRevertir({
      abonoId: MOV_ID,
      motivo: 'Cargado al cliente equivocado por error',
      anularPareja: true,
    }), ENV)

    expect(r.status).toBe(200)
    expect(urlLlamada).toContain('/rpc/cxc_anular_pago_dividido')
    expect(await r.json()).toEqual({
      success: true,
      anuladoPareja: true,
      tipo: 'pago_dividido',
      monto: 370,
      montoAbono: 113.98,
      montoCredito: 256.02,
      nuevoSaldoPendiente: 113.98,
      nuevoSaldoFavor: 0,
    })
  })

  it('bloquea con 400 y registra auditoría si el cliente ya gastó parte del saldo a favor (G7)', async () => {
    fetchMock.mockImplementation(async () => new Response(
      JSON.stringify({ code: 'P0001', message: 'CREDITO_PAREJA_YA_USADO:256.02:100.00' }),
      { status: 400 },
    ))

    const r = await handleRevertirAbono(reqRevertir({
      abonoId: MOV_ID,
      motivo: 'Intento de anular después de compra',
      anularPareja: true,
    }), ENV)

    expect(r.status).toBe(400)
    expect((await r.json()).error).toContain('ya usó parte de los $256.02')
    expect(registrarAuditoria).toHaveBeenCalledWith(
      ENV, headers, expect.objectContaining({ accion: 'ANULAR_PAGO_DIVIDIDO_RECHAZADO' }),
    )
  })
})
