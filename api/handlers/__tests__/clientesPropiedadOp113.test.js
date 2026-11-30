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

// ─── Fase 3 — reasignación atómica ────────────────────────────────────────────
import { handleReasignarCliente, handleReasignarClientesBulk, handlePreviewReasignacion } from '../clientes.js'

const CLI = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'
const ENV_ON = { ...ENV, REASIGNAR_MUEVE_COMISIONES: 'true' }
const reqReasig = (body, path = '/api/clientes/reasignar') => new Request(`https://worker.test.invalid${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})
const rpcLlamada = (nombre) => fetchMock.mock.calls.find(([url]) => String(url).endsWith(`/rpc/${nombre}`))
const resultadoRpc = {
  cliente_id: CLI, nombre: 'Suplaca', vendedor_origen: VEND, vendedor_destino: OTRO, mover_comisiones: true,
  comisiones_movidas: [{ comision_id: 'k1', despacho_numero: 4956, estado: 'generada', monto: 13.43 }],
  monto_movido: 13.43, comisiones_no_movidas: [], liberaciones_movidas: 1,
}

describe('OP-2026-113 Fase 3 — reasignación atómica (interruptor encendido)', () => {
  it('llama a reasignar_cliente_atomico con empresa, motivo y elección, y deja auditoría con las comisiones movidas', async () => {
    setAuth(op('administracion'))
    fetchMock.mockResolvedValueOnce(jsonResponse(resultadoRpc))
    const res = await handleReasignarCliente(reqReasig({ clienteId: CLI, nuevoVendedorId: OTRO, motivo: '  Cliente mal asignado  ', moverComisiones: true }), ENV_ON)
    expect(res.status).toBe(200)
    const [, init] = rpcLlamada('reasignar_cliente_atomico')
    expect(JSON.parse(init.body)).toEqual({
      p_cuenta_id: ACCOUNT, p_cliente_id: CLI, p_nuevo_vendedor: OTRO, p_motivo: 'Cliente mal asignado',
      p_mover_comisiones: true, p_operador_id: VEND,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1) // una sola operación en la base
    expect(registrarAuditoria.mock.calls[0][2]).toMatchObject({
      accion: 'REASIGNAR_CLIENTE', meta: { monto_movido: 13.43, mover_comisiones: true },
    })
  })

  it('moverComisiones=false se respeta', async () => {
    setAuth(op('jefe'))
    fetchMock.mockResolvedValueOnce(jsonResponse({ ...resultadoRpc, comisiones_movidas: [], monto_movido: 0 }))
    await handleReasignarCliente(reqReasig({ clienteId: CLI, nuevoVendedorId: OTRO, motivo: 'Vendedor se retira', moverComisiones: false }), ENV_ON)
    expect(JSON.parse(rpcLlamada('reasignar_cliente_atomico')[1].body).p_mover_comisiones).toBe(false)
  })

  it('motivo vacío o corto: 400 sin tocar la base', async () => {
    setAuth(op('administracion'))
    for (const motivo of [undefined, '', 'corto', '  a b c  ']) {
      const res = await handleReasignarCliente(reqReasig({ clienteId: CLI, nuevoVendedorId: OTRO, motivo }), ENV_ON)
      expect(res.status).toBe(400)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  for (const rol of ['supervisor', 'vendedor']) {
    it(`${rol}: 403 sin tocar la base`, async () => {
      setAuth(op(rol))
      const res = await handleReasignarCliente(reqReasig({ clienteId: CLI, nuevoVendedorId: OTRO, motivo: 'Motivo suficiente' }), ENV_ON)
      expect(res.status).toBe(403)
      expect(fetchMock).not.toHaveBeenCalled()
    })
  }

  it('traduce los errores de la base a mensajes claros', async () => {
    setAuth(op('administracion'))
    const casos = [
      ['OP113_CLIENTE_NO_ENCONTRADO', 404], ['OP113_MISMO_VENDEDOR', 400],
      ['OP113_DESTINO_INVALIDO: x', 400], ['OP113_COMISIONES_CAMBIARON: x', 409], ['otro error', 500],
    ]
    for (const [mensaje, status] of casos) {
      fetchMock.mockResolvedValueOnce(jsonResponse({ message: mensaje }, 400))
      const res = await handleReasignarCliente(reqReasig({ clienteId: CLI, nuevoVendedorId: OTRO, motivo: 'Motivo suficiente' }), ENV_ON)
      expect(res.status).toBe(status)
    }
    expect(registrarAuditoria).not.toHaveBeenCalled()
  })

  it('masiva: llama a reasignar_clientes_bulk_atomico y exige motivo', async () => {
    setAuth(op('administracion'))
    const corto = await handleReasignarClientesBulk(reqReasig({ vendedorOrigenId: VEND, vendedorDestinoId: OTRO }, '/api/clientes/reasignar-bulk'), ENV_ON)
    expect(corto.status).toBe(400)
    fetchMock.mockResolvedValueOnce(jsonResponse({ reasignados: 3, comisiones_movidas: 2, comisiones_no_movidas: 1, monto_movido: 20, detalle: [] }))
    const res = await handleReasignarClientesBulk(reqReasig({ vendedorOrigenId: VEND, vendedorDestinoId: OTRO, motivo: 'Vendedor se retira', moverComisiones: true }, '/api/clientes/reasignar-bulk'), ENV_ON)
    expect(res.status).toBe(200)
    expect(JSON.parse(rpcLlamada('reasignar_clientes_bulk_atomico')[1].body)).toMatchObject({ p_vendedor_origen: VEND, p_vendedor_destino: OTRO, p_mover_comisiones: true })
    expect(registrarAuditoria.mock.calls[0][2].accion).toBe('REASIGNAR_CLIENTES_BULK')
  })

  it('vista previa: devuelve el resumen de la base', async () => {
    setAuth(op('jefe'))
    fetchMock.mockResolvedValueOnce(jsonResponse({ movibles: 2, monto_movible: 16, no_movibles: 1, detalle: [] }))
    const res = await handlePreviewReasignacion(new Request(`https://w.test/api/clientes/reasignar/preview?clienteId=${CLI}&nuevoVendedorId=${OTRO}`), ENV_ON)
    expect(await res.json()).toMatchObject({ disponible: true, movibles: 2, monto_movible: 16 })
    expect(JSON.parse(rpcLlamada('preview_reasignacion_cliente')[1].body)).toEqual({ p_cuenta_id: ACCOUNT, p_cliente_id: CLI, p_nuevo_vendedor: OTRO })
  })
})

describe('OP-2026-113 Fase 3 — interruptor apagado (vuelta atrás)', () => {
  it('sin REASIGNAR_MUEVE_COMISIONES usa la reasignación anterior y no llama a las funciones nuevas', async () => {
    setAuth(op('administracion'))
    fetchMock.mockResolvedValueOnce(jsonResponse([{ id: CLI, nombre: 'Cliente', vendedor_id: VEND }]))
    fetchMock.mockResolvedValue(jsonResponse([]))
    await handleReasignarCliente(reqReasig({ clienteId: CLI, nuevoVendedorId: OTRO }), ENV)
    expect(String(fetchMock.mock.calls[0][0])).toContain('/rest/v1/clientes?id=eq.')
    expect(rpcLlamada('reasignar_cliente_atomico')).toBeUndefined()
  })

  it('vista previa con el interruptor apagado: disponible=false', async () => {
    setAuth(op('administracion'))
    const res = await handlePreviewReasignacion(new Request(`https://w.test/api/clientes/reasignar/preview?clienteId=${CLI}`), ENV)
    expect(await res.json()).toEqual({ disponible: false })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

// ─── Fase 4 — RIF normalizado ─────────────────────────────────────────────────
import { normalizarRif, handleCheckRif, handleActualizarCliente } from '../clientes.js'
import { verifyAuth } from '../../lib/auth.js'

describe('OP-2026-113 Fase 4 — RIF/cédula normalizado', () => {
  it('normalizarRif: mayúsculas, solo letras y números; vacío → null', () => {
    expect(normalizarRif('J-12345678-9')).toBe('J123456789')
    expect(normalizarRif('j123456789')).toBe('J123456789')
    expect(normalizarRif('J.12345678.9')).toBe('J123456789')
    expect(normalizarRif(' v 12.345.678 ')).toBe('V12345678')
    expect(normalizarRif('')).toBeNull()
    expect(normalizarRif(' - ')).toBeNull()
    expect(normalizarRif(null)).toBeNull()
  })

  it('crear con un RIF ya usado (escrito distinto): 409 con nombre del cliente y del dueño, sin insertar', async () => {
    setAuth(op('vendedor'))
    fetchMock.mockResolvedValueOnce(jsonResponse([{ id: 'x', nombre: 'Suplaca', activo: true, vendedor: { nombre: 'Wendy Lozano TP' } }]))
    const res = await handleCrearCliente(request({ nombre: 'Suplaca 2', rif_cedula: 'j.12345678.9' }), ENV)
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('Ya existe un cliente con ese RIF/cédula: "Suplaca" — asignado a Wendy Lozano TP')
    expect(String(fetchMock.mock.calls[0][0])).toContain('rif_normalizado=eq.J123456789')
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('activo=eq.true') // incluye inactivos
    expect(cuerpoInsert()).toBeNull()
  })

  it('si el existente está inactivo, el mensaje pide reactivarlo', async () => {
    setAuth(op('vendedor'))
    fetchMock.mockResolvedValueOnce(jsonResponse([{ id: 'x', nombre: 'Viejo', activo: false, vendedor: { nombre: 'Edgar' } }]))
    const res = await handleCrearCliente(request({ nombre: 'Nuevo', rif_cedula: 'V-1' }), ENV)
    expect((await res.json()).error).toMatch(/inactivo: reactívalo/)
  })

  it('si la base frena el alta por RIF repetido (dos altas a la vez): 409 claro', async () => {
    setAuth(op('vendedor'))
    fetchMock.mockResolvedValueOnce(jsonResponse([]))                                                // revisión previa: libre
    fetchMock.mockResolvedValueOnce(new Response('{"code":"23505","message":"duplicate key value violates unique constraint \\"clientes_cuenta_rif_normalizado_uniq\\""}', { status: 409 }))
    fetchMock.mockResolvedValueOnce(jsonResponse([{ id: 'x', nombre: 'Gemelo', activo: true, vendedor: { nombre: 'Ana' } }]))
    const res = await handleCrearCliente(request({ nombre: 'Gemelo 2', rif_cedula: 'J-9' }), ENV)
    expect(res.status).toBe(409)
    expect((await res.json()).error).toContain('"Gemelo" — asignado a Ana')
    expect(registrarAuditoria).not.toHaveBeenCalled()
  })

  it('editar: busca el RIF normalizado excluyendo al propio cliente', async () => {
    setAuth(op('administracion'))
    fetchMock.mockResolvedValueOnce(jsonResponse([{ id: CLI }]))   // existe el cliente a editar (si aplica)
    fetchMock.mockResolvedValue(jsonResponse([]))
    await handleActualizarCliente(request({ id: CLI, nombre: 'Cliente', rif_cedula: 'J-12345678-9' }), ENV)
    const llamada = fetchMock.mock.calls.find(([u]) => String(u).includes('rif_normalizado=eq.'))
    expect(String(llamada[0])).toContain('rif_normalizado=eq.J123456789')
    expect(String(llamada[0])).toContain(`id=neq.${CLI}`)
  })

  it('check-rif (aviso del formulario): usa el RIF normalizado y avisa si está inactivo', async () => {
    verifyAuth.mockResolvedValue({ id: ACCOUNT })
    fetchMock.mockResolvedValueOnce(jsonResponse([{ id: 'x', nombre: 'Suplaca', activo: false, vendedor: { nombre: 'Wendy' } }]))
    const res = await handleCheckRif(new Request('https://w.test/api/clientes/check-rif?rif=j-12345678-9'), ENV)
    expect(await res.json()).toEqual({ existe: true, nombre: 'Suplaca', vendedor: 'Wendy', activo: false })
    expect(String(fetchMock.mock.calls[0][0])).toContain('rif_normalizado=eq.J123456789')
  })

  it('check-rif con RIF vacío o solo símbolos: no consulta la base', async () => {
    verifyAuth.mockResolvedValue({ id: ACCOUNT })
    const res = await handleCheckRif(new Request('https://w.test/api/clientes/check-rif?rif=%20-%20'), ENV)
    expect(await res.json()).toEqual({ existe: false })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

// ─── Fase 5 — clientes parecidos ──────────────────────────────────────────────
import { modoAntiduplicado, handleBuscarParecidos } from '../clientes.js'

const parecido = (motivos, extra = {}) => ({ cliente_id: 'p1', nombre: 'Suplaca', vendedor_nombre: 'Wendy', activo: true, motivos, ...extra })
const reqParecidos = (body) => new Request('https://w.test/api/clientes/parecidos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const ENV_AVISAR = { ...ENV, CLIENTES_ANTIDUPLICADO_MODO: 'avisar' }
const ENV_BLOQUEAR = { ...ENV, CLIENTES_ANTIDUPLICADO_MODO: 'bloquear' }
/** Alta con: respuesta de parecidos y luego el insert feliz. */
function mockAltaConParecidos(filas) {
  fetchMock.mockResolvedValueOnce(jsonResponse(filas))
  fetchMock.mockImplementationOnce(async (_url, init) => jsonResponse([{ id: 'nuevo-id', ...JSON.parse(init.body) }], 201))
}

describe('OP-2026-113 Fase 5 — clientes parecidos', () => {
  it('modoAntiduplicado: solo "avisar" y "bloquear"; cualquier otra cosa = apagado', () => {
    expect(modoAntiduplicado({ CLIENTES_ANTIDUPLICADO_MODO: 'AVISAR ' })).toBe('avisar')
    expect(modoAntiduplicado({ CLIENTES_ANTIDUPLICADO_MODO: 'bloquear' })).toBe('bloquear')
    expect(modoAntiduplicado({})).toBe('apagado')
    expect(modoAntiduplicado({ CLIENTES_ANTIDUPLICADO_MODO: 'si' })).toBe('apagado')
  })

  it('ruta de parecidos con el interruptor apagado: lista vacía sin consultar la base', async () => {
    setAuth(op('vendedor'))
    const res = await handleBuscarParecidos(reqParecidos({ nombre: 'X' }), ENV)
    expect(await res.json()).toEqual({ modo: 'apagado', parecidos: [] })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('ruta de parecidos: manda empresa, nombre, teléfono, RIF y exclusión; traduce los motivos', async () => {
    setAuth(op('vendedor'))
    fetchMock.mockResolvedValueOnce(jsonResponse([parecido(['telefono', 'nombre'])]))
    const res = await handleBuscarParecidos(reqParecidos({ nombre: 'Suplaca CA', telefono: '+584141234567', rif_cedula: 'J-1', exclude: CLI }), ENV_AVISAR)
    expect(await res.json()).toEqual({ modo: 'avisar', parecidos: [{ id: 'p1', nombre: 'Suplaca', vendedor: 'Wendy', activo: true, motivos: ['telefono', 'nombre'], motivo_texto: 'mismo teléfono, mismo nombre' }] })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ p_cuenta_id: ACCOUNT, p_nombre: 'Suplaca CA', p_telefono: '+584141234567', p_rif: 'J-1', p_excluir: CLI, p_limite: 5 })
  })

  it('ruta de parecidos: "personal de la empresa" no se compara', async () => {
    setAuth(op('administracion'))
    const res = await handleBuscarParecidos(reqParecidos({ nombre: 'Empleado', tipo_cliente: 'personal' }), ENV_AVISAR)
    expect((await res.json()).parecidos).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('crear en modo "avisar" con un parecido: se crea igual y queda marcado posible_duplicado_de', async () => {
    setAuth(op('vendedor'))
    mockAltaConParecidos([parecido(['telefono'])])
    const res = await handleCrearCliente(request({ nombre: 'Suplaca 2', telefono: '+584141234567' }), ENV_AVISAR)
    expect(res.status).toBe(201)
    expect(cuerpoInsert().posible_duplicado_de).toBe('p1')
    expect(registrarAuditoria.mock.calls[0][2].meta.posible_duplicado_de).toBe('p1')
  })

  it('crear sin parecidos: no manda la marca', async () => {
    setAuth(op('vendedor'))
    mockAltaConParecidos([])
    await handleCrearCliente(request({ nombre: 'Único' }), ENV_AVISAR)
    expect(cuerpoInsert()).not.toHaveProperty('posible_duplicado_de')
  })

  it('crear con el interruptor apagado: no busca parecidos', async () => {
    setAuth(op('vendedor'))
    mockAltaFeliz()
    await handleCrearCliente(request({ nombre: 'Algo', telefono: '+584141234567' }), ENV)
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('buscar_clientes_parecidos'))).toBe(false)
  })

  it('si la búsqueda de parecidos falla, el cliente se crea igual (el aviso nunca impide guardar)', async () => {
    setAuth(op('vendedor'))
    fetchMock.mockResolvedValueOnce(new Response('error', { status: 500 }))
    fetchMock.mockImplementationOnce(async (_url, init) => jsonResponse([{ id: 'nuevo-id', ...JSON.parse(init.body) }], 201))
    const res = await handleCrearCliente(request({ nombre: 'Algo' }), ENV_AVISAR)
    expect(res.status).toBe(201)
  })

  it('modo "bloquear": un vendedor NO puede crear con el mismo teléfono o documento que otro cliente', async () => {
    setAuth(op('vendedor'))
    for (const motivo of ['telefono', 'documento']) {
      fetchMock.mockResolvedValueOnce(jsonResponse([parecido([motivo])]))
      const res = await handleCrearCliente(request({ nombre: 'Copia' }), ENV_BLOQUEAR)
      expect(res.status).toBe(409)
      expect((await res.json()).error).toMatch(/Se parece a "Suplaca" — asignado a Wendy .*Pide a administración/)
    }
    expect(cuerpoInsert()).toBeNull()
  })

  it('modo "bloquear": parecido solo por nombre no bloquea; administración sí puede crear (queda marcado)', async () => {
    setAuth(op('vendedor'))
    mockAltaConParecidos([parecido(['nombre'])])
    expect((await handleCrearCliente(request({ nombre: 'Suplaca' }), ENV_BLOQUEAR)).status).toBe(201)
    vi.clearAllMocks()
    setAuth(op('administracion'))
    mockAltaConParecidos([parecido(['telefono'])])
    const res = await handleCrearCliente(request({ nombre: 'Suplaca' }), ENV_BLOQUEAR)
    expect(res.status).toBe(201)
    expect(cuerpoInsert().posible_duplicado_de).toBe('p1')
  })
})

describe('OP-2026-113 Fase 5 — teléfono de un trabajador', () => {
  const trabajador = { cliente_id: 'w1', nombre: 'Niki Ramirez', vendedor_nombre: null, activo: true, motivos: ['telefono_trabajador'] }
  it('modo avisar: se crea, no queda marcado como duplicado y la bitácora anota el teléfono de trabajador', async () => {
    setAuth(op('vendedor'))
    mockAltaConParecidos([trabajador])
    const res = await handleCrearCliente(request({ nombre: 'Cliente X', telefono: '+584125550000' }), ENV_AVISAR)
    expect(res.status).toBe(201)
    expect(cuerpoInsert()).not.toHaveProperty('posible_duplicado_de')
    expect(registrarAuditoria.mock.calls[0][2].meta.telefono_trabajador).toBe('Niki Ramirez')
  })
  it('modo bloquear: un vendedor no puede usar el teléfono de un trabajador; administración sí', async () => {
    setAuth(op('vendedor'))
    fetchMock.mockResolvedValueOnce(jsonResponse([trabajador]))
    const res = await handleCrearCliente(request({ nombre: 'Cliente X' }), ENV_BLOQUEAR)
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('Ese teléfono es de un trabajador (Niki Ramirez). Usa el teléfono del cliente.')
    vi.clearAllMocks()
    setAuth(op('administracion'))
    mockAltaConParecidos([trabajador])
    expect((await handleCrearCliente(request({ nombre: 'Cliente X' }), ENV_BLOQUEAR)).status).toBe(201)
  })
  it('la ruta de parecidos traduce el motivo', async () => {
    setAuth(op('vendedor'))
    fetchMock.mockResolvedValueOnce(jsonResponse([trabajador]))
    const res = await handleBuscarParecidos(reqParecidos({ nombre: 'X', telefono: '1' }), ENV_AVISAR)
    expect((await res.json()).parecidos[0]).toMatchObject({ nombre: 'Niki Ramirez', motivos: ['telefono_trabajador'], motivo_texto: 'teléfono de un trabajador' })
  })
})

// ─── Fase 6 — tipo de cliente según la letra del documento ────────────────────
import { errorTipoDocumento, tipoDocumentoEstricto } from '../clientes.js'

const ENV_TIPO = { ...ENV, TIPO_DOCUMENTO_ESTRICTO: 'true' }

describe('OP-2026-113 Fase 6 — Empresa / Persona estricto', () => {
  it('reglas: Natural V/E/P, Jurídico J/G/C; personal y sin documento no se revisan', () => {
    for (const d of ['V12345678', 'E-8123456', 'P1234567', 'v-12.345.678']) expect(errorTipoDocumento('natural', d)).toBeNull()
    for (const d of ['J-12345678-9', 'G-20000001-0', 'C-12345678-1']) expect(errorTipoDocumento('juridico', d)).toBeNull()
    expect(errorTipoDocumento('natural', 'J-12345678-9')).toMatch(/empieza con J.*Cambia el tipo a Jurídico \(empresa\)/)
    expect(errorTipoDocumento('juridico', 'V12345678')).toMatch(/empieza con V.*Cambia el tipo a Natural \(persona\)/)
    expect(errorTipoDocumento('juridico', '12345678')).toMatch(/debe empezar con J, G, C/)
    expect(errorTipoDocumento('personal', 'J-1')).toBeNull()
    expect(errorTipoDocumento('natural', '')).toBeNull()
    expect(errorTipoDocumento('natural', null)).toBeNull()
  })

  it('interruptor: solo "true" lo enciende', () => {
    expect(tipoDocumentoEstricto(ENV_TIPO)).toBe(true)
    expect(tipoDocumentoEstricto({ TIPO_DOCUMENTO_ESTRICTO: ' TRUE ' })).toBe(true)
    expect(tipoDocumentoEstricto(ENV)).toBe(false)
    expect(tipoDocumentoEstricto({ TIPO_DOCUMENTO_ESTRICTO: 'false' })).toBe(false)
  })

  it('crear Natural con RIF J (encendido): 400 claro, sin consultar ni insertar', async () => {
    setAuth(op('vendedor'))
    const res = await handleCrearCliente(request({ nombre: 'Ferretería X', rif_cedula: 'J-12345678-9', tipo_cliente: 'natural' }), ENV_TIPO)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/Cambia el tipo a Jurídico/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('crear sin tipo (queda Natural) con RIF J: también se frena', async () => {
    setAuth(op('vendedor'))
    const res = await handleCrearCliente(request({ nombre: 'Sin tipo', rif_cedula: 'J-12345678-9' }), ENV_TIPO)
    expect(res.status).toBe(400)
  })

  it('crear Jurídico con RIF G (encendido): pasa', async () => {
    setAuth(op('vendedor'))
    mockAltaFeliz({ conRif: true })
    const res = await handleCrearCliente(request({ nombre: 'Alcaldía', rif_cedula: 'G-20000001-0', tipo_cliente: 'juridico' }), ENV_TIPO)
    expect(res.status).toBe(201)
    expect(cuerpoInsert().tipo_cliente).toBe('juridico')
  })

  it('apagado (vuelta atrás): Natural con RIF J se crea como antes', async () => {
    setAuth(op('vendedor'))
    mockAltaFeliz({ conRif: true })
    const res = await handleCrearCliente(request({ nombre: 'Ferretería X', rif_cedula: 'J-12345678-9', tipo_cliente: 'natural' }), ENV)
    expect(res.status).toBe(201)
  })

  it('editar un cliente viejo cruzado sin corregirlo: 400; corrigiendo el tipo: pasa', async () => {
    setAuth(op('administracion'))
    const r1 = await handleActualizarCliente(request({ id: CLI, nombre: 'Viejo', rif_cedula: 'J-12345678-9', tipo_cliente: 'natural' }), ENV_TIPO)
    expect(r1.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
    fetchMock.mockResolvedValueOnce(jsonResponse([]))                                   // RIF libre
    fetchMock.mockResolvedValueOnce(jsonResponse([{ id: CLI, tipo_cliente: 'juridico' }])) // PATCH
    const r2 = await handleActualizarCliente(request({ id: CLI, nombre: 'Viejo', rif_cedula: 'J-12345678-9', tipo_cliente: 'juridico' }), ENV_TIPO)
    expect(r2.status).toBe(200)
  })

  it('pasar a personal de la empresa con cualquier documento: no se revisa', async () => {
    setAuth(op('administracion'))
    fetchMock.mockResolvedValueOnce(jsonResponse([]))                  // RIF libre
    fetchMock.mockResolvedValueOnce(jsonResponse([{ id: EMPRESA }]))   // usuario EMPRESA
    fetchMock.mockResolvedValueOnce(jsonResponse([{ id: CLI }]))       // PATCH
    const res = await handleActualizarCliente(request({ id: CLI, nombre: 'Empleado', rif_cedula: 'J-1', tipo_cliente: 'personal' }), ENV_TIPO)
    expect(res.status).toBe(200)
  })
})

// ─── Fase 7 — listados de revisión ────────────────────────────────────────────
import { handleRevisionClientes } from '../clientes.js'

describe('OP-2026-113 Fase 7 — listados de revisión', () => {
  const reqRev = () => new Request('https://worker.test.invalid/api/clientes/revision')
  it('vendedor, supervisor, administración y jefe: 403 sin consultar la base (solo desarrollador, 2026-11-30)', async () => {
    for (const rol of ['vendedor', 'supervisor', 'administracion', 'jefe']) {
      setAuth(op(rol))
      const res = await handleRevisionClientes(reqRev(), ENV)
      expect(res.status).toBe(403)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('desarrollador: lee las tres vistas filtradas por su empresa y arma el resumen', async () => {
    setAuth(op('desarrollador'))
    fetchMock.mockImplementation(async (url) => {
      const u = String(url)
      if (u.includes('v_comisiones_distintas_dueno')) return jsonResponse([{ comision_id: 'k1', monto: '1.10' }, { comision_id: 'k2', monto: '1.03' }])
      if (u.includes('v_clientes_posibles_duplicados')) return jsonResponse([{ cliente_a_id: 'a', cliente_b_id: 'b', motivos: ['telefono'] }])
      return jsonResponse([{ cliente_id: 'c', problema: 'tipo_cruzado' }, { cliente_id: 'd', problema: 'tipo_cruzado' }, { cliente_id: 'e', problema: 'telefono_trabajador' }])
    })
    const res = await handleRevisionClientes(reqRev(), ENV)
    expect(res.status).toBe(200)
    const d = await res.json()
    expect(d.resumen).toEqual({ comisiones: 2, comisiones_monto: 2.13, duplicados: 1, tipo_cruzado: 2, telefono_trabajador: 1 })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    for (const [url] of fetchMock.mock.calls) expect(String(url)).toContain(`cuenta_id=eq.${ACCOUNT}`)
  })

  it('si la base falla, 500 claro', async () => {
    setAuth(op('desarrollador'))
    fetchMock.mockImplementation(async () => new Response('relation does not exist', { status: 404 }))
    const res = await handleRevisionClientes(reqRev(), ENV)
    expect(res.status).toBe(500)
    expect((await res.json()).error).toMatch(/No se pudieron leer los listados de revisión/)
    setAuth(op('desarrollador'))
    fetchMock.mockImplementation(async () => jsonResponse([]))
    expect((await handleRevisionClientes(reqRev(), ENV)).status).toBe(200)
  })
})
