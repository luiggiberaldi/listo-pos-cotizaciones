// OP-2026-113 Fases 1 y 2 — propiedad del cliente al crearlo.
// Fase 1: el alta guarda creado_por y deja la anotación CREAR_CLIENTE en la bitácora.
// Fase 2: solo administración, jefe y desarrollador pueden crear a nombre de otro vendedor.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handleCrearCliente } from '../clientes.js'
import { validateOperator } from '../../lib/auth.js'
import { registrarAuditoria } from '../../lib/audit.js'

vi.mock('../../lib/auth.js', () => ({
  SUPER_ADMIN_UUID: '00000000-0000-0000-0000-000000000000',
  validateOperator: vi.fn(),
  verifyAuth: vi.fn(),
}))
vi.mock('../../lib/audit.js', () => ({ registrarAuditoria: vi.fn(async () => null) }))

const ACCOUNT = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa'
const OTRO    = 'cccccccc-3333-4333-8333-cccccccccccc'
const VEND    = 'dddddddd-4444-4444-8444-dddddddddddd'
const EMPRESA = 'eeeeeeee-5555-4555-8555-eeeeeeeeeeee'
const ENV = { SUPABASE_URL: 'https://clientes.test.invalid', SUPABASE_SERVICE_KEY: 'test' }
const headers = { apikey: 'service-test', Authorization: 'Bearer service-test', 'Content-Type': 'application/json' }

const op = (rol, extra = {}) => ({ id: VEND, nombre: `Usuario ${rol}`, rol, cuenta_id: ACCOUNT, ...extra })
const request = (body) => new Request('https://worker.test.invalid/api/clientes', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})
const jsonResponse = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

let fetchMock
function setAuth(operador) {
  validateOperator.mockResolvedValue({ user: { id: ACCOUNT, operator_id: operador.id }, operador, headers, ip: '127.0.0.1' })
}
/** Devuelve el cuerpo enviado en el POST a /clientes. */
function cuerpoInsert() {
  const llamada = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/rest/v1/clientes') && init?.method === 'POST')
  return llamada ? JSON.parse(llamada[1].body) : null
}
function mockAltaFeliz({ conRif = false, personal = false } = {}) {
  if (conRif) fetchMock.mockResolvedValueOnce(jsonResponse([]))            // chequeo de RIF: libre
  if (personal) fetchMock.mockResolvedValueOnce(jsonResponse([{ id: EMPRESA }])) // usuario EMPRESA
  fetchMock.mockImplementationOnce(async (_url, init) => jsonResponse([{ id: 'nuevo-id', ...JSON.parse(init.body) }], 201))
}

beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock) })
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('OP-2026-113 Fase 1 — quién creó el cliente', () => {
  it('guarda creado_por y creado_por_nombre de quien opera', async () => {
    setAuth(op('vendedor'))
    mockAltaFeliz()
    const res = await handleCrearCliente(request({ nombre: 'Cliente A' }), ENV)
    expect(res.status).toBe(201)
    expect(cuerpoInsert()).toMatchObject({ creado_por: VEND, creado_por_nombre: 'Usuario vendedor', vendedor_id: VEND })
  })

  it('escribe CREAR_CLIENTE en la bitácora con el id del cliente nuevo', async () => {
    setAuth(op('vendedor'))
    mockAltaFeliz()
    await handleCrearCliente(request({ nombre: 'Cliente B' }), ENV)
    expect(registrarAuditoria).toHaveBeenCalledTimes(1)
    expect(registrarAuditoria.mock.calls[0][2]).toMatchObject({
      accion: 'CREAR_CLIENTE', categoria: 'CLIENTE', entidadTipo: 'cliente', entidadId: 'nuevo-id', usuarioId: VEND,
    })
  })

  it('si la base rechaza el alta, no escribe en la bitácora', async () => {
    setAuth(op('vendedor'))
    fetchMock.mockResolvedValueOnce(new Response('error', { status: 500 }))
    const res = await handleCrearCliente(request({ nombre: 'Cliente C' }), ENV)
    expect(res.status).toBe(500)
    expect(registrarAuditoria).not.toHaveBeenCalled()
  })
})

describe('OP-2026-113 Fase 2 — nadie crea clientes a nombre de otro', () => {
  for (const rol of ['vendedor', 'supervisor']) {
    it(`${rol}: se ignora el vendedor_id ajeno y el dueño es quien crea`, async () => {
      setAuth(op(rol))
      mockAltaFeliz()
      const res = await handleCrearCliente(request({ nombre: 'Cliente D', vendedor_id: OTRO }), ENV)
      expect(res.status).toBe(201)
      expect(cuerpoInsert().vendedor_id).toBe(VEND)
    })
  }

  it('vendedor externo: siempre queda como dueño', async () => {
    setAuth(op('administracion', { es_externo: true }))
    mockAltaFeliz()
    await handleCrearCliente(request({ nombre: 'Cliente E', vendedor_id: OTRO }), ENV)
    expect(cuerpoInsert().vendedor_id).toBe(VEND)
  })

  for (const rol of ['administracion', 'jefe', 'desarrollador']) {
    it(`${rol}: sí puede asignar el cliente a otro vendedor`, async () => {
      setAuth(op(rol))
      mockAltaFeliz()
      await handleCrearCliente(request({ nombre: 'Cliente F', vendedor_id: OTRO }), ENV)
      expect(cuerpoInsert()).toMatchObject({ vendedor_id: OTRO, creado_por: VEND })
    })
  }

  it('administración con vendedor_id inválido: rechazado sin tocar la base', async () => {
    setAuth(op('administracion'))
    const res = await handleCrearCliente(request({ nombre: 'Cliente G', vendedor_id: 'no-es-uuid' }), ENV)
    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('"Personal de la empresa" sigue pasando a EMPRESA, también para un vendedor', async () => {
    setAuth(op('vendedor'))
    mockAltaFeliz({ personal: true })
    await handleCrearCliente(request({ nombre: 'Empleado H', tipo_cliente: 'personal', categoria: 'chofer' }), ENV)
    expect(cuerpoInsert()).toMatchObject({ vendedor_id: EMPRESA, tipo_cliente: 'personal', creado_por: VEND })
  })
})
