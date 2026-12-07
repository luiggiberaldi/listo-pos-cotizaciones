// api/handlers/__tests__/clientesCuarentenaOp137.test.js
// Pruebas OP-2026-137: cuarentena automática por mismo número de documento con distinto prefijo,
// notificación push a Administración/Jefe y bandeja de resolución (Activar / Descartar).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../../lib/auth.js', () => ({
  verifyAuth: vi.fn(),
  validateOperator: vi.fn(),
}))

vi.mock('../../lib/audit.js', () => ({
  registrarAuditoria: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../../lib/notificarPush.js', () => ({
  enviarPush: vi.fn().mockResolvedValue({ sent: 1, failed: 0, removed: 0, destinos: 1 }),
  programar: vi.fn((_env, fn) => fn()),
}))

import { validateOperator } from '../../lib/auth.js'
import { registrarAuditoria } from '../../lib/audit.js'
import { enviarPush } from '../../lib/notificarPush.js'
import {
  handleCrearCliente,
  handleBuscarParecidos,
  handleActivarCliente,
  handleListarCuarentenaClientes,
  handleResolverCuarentenaCliente,
} from '../clientes.js'

const CUENTA_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const VENDEDOR_ID = '11111111-1111-4111-8111-111111111111'
const ADMIN_ID = '22222222-2222-4222-8222-222222222222'
const EXISTENTE_ID = '33333333-3333-4333-8333-333333333333'
const NUEVO_ID = '44444444-4444-4444-8444-444444444444'

const ENV = {
  SUPABASE_URL: 'http://supabase.test.invalid',
  SUPABASE_SERVICE_KEY: 'test-service-key',
  CLIENTES_ANTIDUPLICADO_MODO: 'avisar',
}

function mockOperator(rol, id = VENDEDOR_ID, nombre = 'Operador Test') {
  validateOperator.mockResolvedValue({
    user: { id: CUENTA_ID, operator_id: id },
    operador: { id, nombre, rol, es_externo: false },
    headers: { apikey: 'k', Authorization: 'Bearer k', 'Content-Type': 'application/json' },
    ip: '127.0.0.1',
  })
}

function okJson(data, status = 200) {
  return { ok: true, status, json: async () => data, text: async () => JSON.stringify(data) }
}

describe('OP-2026-137 — Cuarentena por mismo número de documento y distinto prefijo', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => vi.unstubAllGlobals())

  it('vendedor crea J-12345678 existiendo V-12345678: nace desactivado en cuarentena y avisa por push a admin y jefe', async () => {
    mockOperator('vendedor', VENDEDOR_ID, 'Carlos Vendedor')
    let payloadInsertado = null

    vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
      const u = String(url)
      if (u.includes('rif_normalizado=eq.')) return okJson([])
      if (u.includes('rpc/buscar_mismo_numero_distinto_prefijo')) {
        return okJson([{
          cliente_id: EXISTENTE_ID,
          nombre: 'Juan Pérez',
          rif_cedula: 'V-12345678',
          telefono: '+584141112233',
          vendedor_nombre: 'Ana',
          activo: true,
        }])
      }
      if (u.includes('rpc/buscar_clientes_parecidos')) return okJson([])
      if (u.endsWith('/rest/v1/clientes') && opts.method === 'POST') {
        payloadInsertado = JSON.parse(opts.body)
        return okJson([{ id: NUEVO_ID, ...payloadInsertado }], 201)
      }
      return okJson([])
    }))

    const req = new Request('https://app.test/api/clientes/crear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nombre: 'Inversiones JP C.A.', rif_cedula: 'J-12345678', tipo_cliente: 'juridico' }),
    })
    const res = await handleCrearCliente(req, ENV)
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(payloadInsertado.activo).toBe(false)
    expect(payloadInsertado.pendiente_revision_duplicado).toBe(true)
    expect(payloadInsertado.posible_duplicado_de).toBe(EXISTENTE_ID)
    expect(body.en_cuarentena).toBe(true)
    expect(body.cuarentena_coincide_con.rif_cedula).toBe('V-12345678')
    expect(enviarPush).toHaveBeenCalledWith(ENV, expect.objectContaining({
      roles: ['administracion', 'jefe'],
    }))
    expect(registrarAuditoria).toHaveBeenCalledWith(ENV, expect.any(Object), expect.objectContaining({
      accion: 'CREAR_CLIENTE',
      meta: expect.objectContaining({ en_cuarentena: true, coincidencia_otro_prefijo_con: EXISTENTE_ID }),
    }))
  })

  it('administracion o jefe crea J-12345678 existiendo V-12345678: nace activo de una vez y sin cuarentena', async () => {
    mockOperator('administracion', ADMIN_ID, 'María Admin')
    let payloadInsertado = null

    vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
      const u = String(url)
      if (u.includes('rif_normalizado=eq.')) return okJson([])
      if (u.includes('rpc/buscar_mismo_numero_distinto_prefijo')) {
        return okJson([{
          cliente_id: EXISTENTE_ID,
          nombre: 'Juan Pérez',
          rif_cedula: 'V-12345678',
          vendedor_nombre: 'Ana',
          activo: true,
        }])
      }
      if (u.includes('rpc/buscar_clientes_parecidos')) return okJson([])
      if (u.endsWith('/rest/v1/clientes') && opts.method === 'POST') {
        payloadInsertado = JSON.parse(opts.body)
        return okJson([{ id: NUEVO_ID, ...payloadInsertado }], 201)
      }
      return okJson([])
    }))

    const req = new Request('https://app.test/api/clientes/crear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nombre: 'Inversiones JP C.A.', rif_cedula: 'J-12345678', tipo_cliente: 'juridico' }),
    })
    const res = await handleCrearCliente(req, ENV)
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(payloadInsertado.activo).toBe(true)
    expect(payloadInsertado.pendiente_revision_duplicado).toBeUndefined()
    expect(body.en_cuarentena).toBe(false)
    expect(enviarPush).not.toHaveBeenCalled()
  })

  it('handleBuscarParecidos devuelve documento_otro_prefijo e ira_a_cuarentena=true para vendedor y false para jefe', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const u = String(url)
      if (u.includes('rpc/buscar_mismo_numero_distinto_prefijo')) {
        return okJson([{ cliente_id: EXISTENTE_ID, nombre: 'Juan Pérez', rif_cedula: 'V-12345678', vendedor_nombre: 'Ana', activo: true }])
      }
      return okJson([])
    }))

    mockOperator('vendedor')
    const resV = await handleBuscarParecidos(new Request('https://app.test/api/clientes/parecidos', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nombre: 'Otro', rif_cedula: 'J-12345678', tipo_cliente: 'juridico' }),
    }), ENV)
    const dataV = await resV.json()
    expect(dataV.ira_a_cuarentena).toBe(true)
    expect(dataV.parecidos[0].motivos).toContain('documento_otro_prefijo')

    mockOperator('jefe', ADMIN_ID, 'Jefe')
    const resJ = await handleBuscarParecidos(new Request('https://app.test/api/clientes/parecidos', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nombre: 'Otro', rif_cedula: 'J-12345678', tipo_cliente: 'juridico' }),
    }), ENV)
    const dataJ = await resJ.json()
    expect(Boolean(dataJ.ira_a_cuarentena)).toBe(false)
    expect(dataJ.parecidos[0].motivos).toContain('documento_otro_prefijo')
  })

  it('G1: handleActivarCliente bloquea con 403 reactivar un cliente en cuarentena por la vía normal', async () => {
    mockOperator('vendedor')
    vi.stubGlobal('fetch', vi.fn(async () => okJson([{ id: NUEVO_ID, pendiente_revision_duplicado: true }])))

    const req = new Request('https://app.test/api/clientes/activar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://app.test' },
      body: JSON.stringify({ id: NUEVO_ID }),
    })
    const res = await handleActivarCliente(req, ENV)
    expect(res.status).toBe(403)
  })

  it('solo administracion y jefe acceden a la bandeja de cuarentena (vendedor y desarrollador reciben 403)', async () => {
    for (const rol of ['vendedor', 'supervisor', 'desarrollador']) {
      mockOperator(rol)
      const res = await handleListarCuarentenaClientes(new Request('https://app.test/api/clientes/cuarentena'), ENV)
      expect(res.status).toBe(403)
    }

    mockOperator('jefe', ADMIN_ID, 'Jefe')
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (String(url).includes('pendiente_revision_duplicado=eq.true')) {
        return okJson([{ id: NUEVO_ID, nombre: 'Nuevo', posible_duplicado_de: EXISTENTE_ID }])
      }
      return okJson([{ id: EXISTENTE_ID, nombre: 'Existente', rif_cedula: 'V-12345678' }])
    }))
    const resOk = await handleListarCuarentenaClientes(new Request('https://app.test/api/clientes/cuarentena'), ENV)
    const bodyOk = await resOk.json()
    expect(resOk.status).toBe(200)
    expect(bodyOk.total).toBe(1)
    expect(bodyOk.items[0].existente.id).toBe(EXISTENTE_ID)
  })

  it('administracion aprueba cliente en cuarentena: lo activa, registra auditoría y notifica al vendedor', async () => {
    mockOperator('administracion', ADMIN_ID, 'María Admin')
    let patchBody = null

    vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
      if (!opts.method || opts.method === 'GET') {
        return okJson([{
          id: NUEVO_ID,
          nombre: 'Inversiones JP',
          rif_cedula: 'J-12345678',
          creado_por: VENDEDOR_ID,
          creado_por_nombre: 'Carlos',
          posible_duplicado_de: EXISTENTE_ID,
        }])
      }
      if (opts.method === 'PATCH') {
        patchBody = JSON.parse(opts.body)
        return okJson([{ id: NUEVO_ID, ...patchBody }])
      }
      return okJson([])
    }))

    const req = new Request('https://app.test/api/clientes/cuarentena/resolver', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://app.test' },
      body: JSON.stringify({ clienteId: NUEVO_ID, accion: 'aprobar' }),
    })
    const res = await handleResolverCuarentenaCliente(req, ENV)
    expect(res.status).toBe(200)
    expect(patchBody.activo).toBe(true)
    expect(patchBody.pendiente_revision_duplicado).toBe(false)
    expect(registrarAuditoria).toHaveBeenCalledWith(ENV, expect.any(Object), expect.objectContaining({
      accion: 'APROBAR_CLIENTE_CUARENTENA',
    }))
    expect(enviarPush).toHaveBeenCalledWith(ENV, expect.objectContaining({
      userId: VENDEDOR_ID,
    }))
  })

  it('jefe descarta cliente en cuarentena sin movimientos: lo elimina, registra auditoría y notifica al vendedor', async () => {
    mockOperator('jefe', ADMIN_ID, 'Luis Jefe')
    let eliminado = false

    vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
      const u = String(url)
      if (opts.method === 'DELETE') {
        eliminado = true
        return { ok: true, status: 204, text: async () => '' }
      }
      if (u.includes('/rest/v1/cotizaciones') || u.includes('/rest/v1/notas_despacho')) return okJson([])
      return okJson([{
        id: NUEVO_ID,
        nombre: 'Duplicado JP',
        rif_cedula: 'J-12345678',
        saldo_pendiente: 0,
        creado_por: VENDEDOR_ID,
        creado_por_nombre: 'Carlos',
        posible_duplicado_de: EXISTENTE_ID,
      }])
    }))

    const req = new Request('https://app.test/api/clientes/cuarentena/resolver', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://app.test' },
      body: JSON.stringify({ clienteId: NUEVO_ID, accion: 'descartar', motivo: 'Ya existe como persona natural' }),
    })
    const res = await handleResolverCuarentenaCliente(req, ENV)
    expect(res.status).toBe(200)
    expect(eliminado).toBe(true)
    expect(registrarAuditoria).toHaveBeenCalledWith(ENV, expect.any(Object), expect.objectContaining({
      accion: 'DESCARTAR_CLIENTE_CUARENTENA',
    }))
    expect(enviarPush).toHaveBeenCalledWith(ENV, expect.objectContaining({
      userId: VENDEDOR_ID,
    }))
  })
})
