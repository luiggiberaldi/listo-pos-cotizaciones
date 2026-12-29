import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../lib/auth.js', () => ({ validateOperator: vi.fn() }))

import { validateOperator } from '../../lib/auth.js'
import { handleMisVentas } from '../misVentas.js'

const cuenta = '10000000-0000-4000-8000-000000000001'
const yo = '20000000-0000-4000-8000-000000000001'
const otro = '20000000-0000-4000-8000-000000000002'
const desp = '30000000-0000-4000-8000-000000000001'
const cli = '40000000-0000-4000-8000-000000000001'
const env = { SUPABASE_URL: 'https://staging.test.invalid' }

function auth(rol) {
  validateOperator.mockResolvedValue({ user: { id: cuenta }, operador: { id: yo, cuenta_id: cuenta, rol, nombre: 'Edgar' }, headers: {} })
}

let llamadas
function stubDb() {
  llamadas = []
  vi.stubGlobal('fetch', vi.fn(async (u, init = {}) => {
    const url = new URL(u)
    const tabla = url.pathname.split('/').at(-1)
    llamadas.push({ tabla, params: url.searchParams, metodo: init.method || 'GET' })
    const filas = {
      notas_despacho: [{ id: desp, numero: 7, cotizacion_id: null, cliente_id: cli, vendedor_id: yo, estado: 'entregada', creado_en: '2026-11-01T15:00:00Z', total_usd: 50, forma_pago: '[]' }],
      notas_despacho_items: [{ despacho_id: desp, codigo_snap: 'A', nombre_snap: 'Art', unidad_snap: 'und', cantidad: 2, precio_unit_usd: 25, total_linea_usd: 50, orden: 1 }],
      clientes: [{ id: cli, nombre: 'Cliente', rif_cedula: 'J-1' }],
      comisiones: [{ despachoid: desp, vendedorid: yo, totalcomision: 2, calculo_evidencia: null }],
    }[tabla] || []
    return new Response(JSON.stringify(filas), { status: 200 })
  }))
}

const pedir = query => handleMisVentas(new Request(`https://w.test/api/reportes/mis-ventas?${query}`), env)

beforeEach(() => { vi.clearAllMocks(); stubDb() })

describe('GET /api/reportes/mis-ventas', () => {
  it('solo trae ventas de los clientes del operador de la sesión, de su cuenta, aprobadas y en el rango', async () => {
    auth('vendedor')
    const res = await pedir('desde=2026-10-30&hasta=2026-11-05')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.resumen).toEqual({ totalUsd: 50, donacionesUsd: 0, despachos: 1, clientes: 1, unidades: 2, comisionUsd: 2 })
    expect(body.vendedor).toEqual({ nombre: 'Edgar', rol: 'vendedor' })

    const d = llamadas.find(l => l.tabla === 'notas_despacho').params
    // las ventas se buscan por CLIENTES DEL VENDEDOR, no por quién hizo el despacho
    expect(d.get('vendedor_id')).toBeNull()
    expect(d.get('cliente_id')).toBeNull() // se pide el rango completo y el cruce con sus clientes se hace en el servidor
    const cl = llamadas.find(l => l.tabla === 'clientes').params
    expect(cl.get('vendedor_id')).toBe(`eq.${yo}`)
    expect(d.get('cuenta_id')).toBe(`eq.${cuenta}`)
    expect(d.get('estado')).toBe('in.(despachada,entregada)')
    expect(d.getAll('creado_en')).toEqual(['gte.2026-10-30T00:00:00-04:00', 'lt.2026-11-06T00:00:00-04:00'])
    // todo lo demás también queda limitado a la cuenta
    for (const l of llamadas.filter(l => l.tabla !== 'comisiones')) expect(l.params.get('cuenta_id')).toBe(`eq.${cuenta}`)
    const c = llamadas.find(l => l.tabla === 'comisiones').params
    expect(c.get('cuentaid')).toBe(`eq.${cuenta}`)
    expect(llamadas.every(l => l.metodo === 'GET')).toBe(true)
    expect(res.headers.get('Cache-Control')).toContain('no-store')
  })

  it('no acepta pedir ventas de otro vendedor ni filtros extra', async () => {
    auth('vendedor')
    for (const extra of [`vendedorId=${otro}`, `vendedor_id=${otro}`, `cuenta_id=${cuenta}`, 'rol=jefe']) {
      const res = await pedir(`desde=2026-10-30&hasta=2026-11-05&${extra}`)
      expect(res.status).toBe(400)
    }
    expect(llamadas).toHaveLength(0)
  })

  it('vendedor sin comisión: no consulta ni muestra comisiones', async () => {
    auth('vendedor_sin_comision')
    const body = await (await pedir('desde=2026-10-30&hasta=2026-11-05')).json()
    expect(body.resumen.comisionUsd).toBeNull()
    expect(llamadas.some(l => l.tabla === 'comisiones')).toBe(false)
  })

  it('el supervisor ve solo lo suyo', async () => {
    auth('supervisor')
    await pedir('desde=2026-10-30&hasta=2026-11-05')
    expect(llamadas.find(l => l.tabla === 'clientes').params.get('vendedor_id')).toBe(`eq.${yo}`)
  })

  it('sin clientes asignados: no consulta despachos y devuelve vacío', async () => {
    auth('vendedor')
    vi.stubGlobal('fetch', vi.fn(async (u) => { llamadas.push({ tabla: new URL(u).pathname.split('/').at(-1), params: new URL(u).searchParams }); return new Response('[]', { status: 200 }) }))
    const body = await (await pedir('desde=2026-10-30&hasta=2026-11-05')).json()
    expect(body.resumen.despachos).toBe(0)
    expect(body.despachos).toEqual([])
  })

  it('de los despachos del rango solo devuelve los de SUS clientes (el cruce se hace en el servidor)', async () => {
    auth('vendedor')
    const ajeno = '40000000-0000-4000-8000-0000000000ff'
    vi.stubGlobal('fetch', vi.fn(async (u) => {
      const tabla = new URL(u).pathname.split('/').at(-1)
      const filas = {
        notas_despacho: [
          { id: desp, numero: 7, cotizacion_id: null, cliente_id: cli, estado: 'entregada', creado_en: '2026-11-01T15:00:00Z', total_usd: 50, forma_pago: '[]' },
          { id: '30000000-0000-4000-8000-0000000000aa', numero: 8, cotizacion_id: null, cliente_id: ajeno, estado: 'entregada', creado_en: '2026-11-01T16:00:00Z', total_usd: 999, forma_pago: '[]' },
        ],
        clientes: [{ id: cli, nombre: 'Cliente', rif_cedula: 'J-1' }],
      }[tabla] || []
      return new Response(JSON.stringify(filas), { status: 200 })
    }))
    const body = await (await pedir('desde=2026-10-30&hasta=2026-11-05')).json()
    expect(body.despachos.map(d => d.numero)).toEqual([7])
    expect(body.resumen.totalUsd).toBe(50)
  })

  it('OP-2026-131: incluye venta de otro vendedor a tu cliente, guardia de sábado en cliente ajeno, respeta reasignados y mantiene sin comisión aún (Opción A)', async () => {
    auth('vendedor')
    const despOtroVendedor = '30000000-0000-4000-8000-000000000002'
    const despGuardia = '30000000-0000-4000-8000-000000000003'
    const despReasignadoAjeno = '30000000-0000-4000-8000-000000000004'
    const despSinComisionAun = '30000000-0000-4000-8000-000000000005'
    const cliAjeno = '40000000-0000-4000-8000-000000000099'

    vi.stubGlobal('fetch', vi.fn(async (u) => {
      const url = new URL(u)
      const tabla = url.pathname.split('/').at(-1)
      let filas = []
      if (tabla === 'clientes') {
        filas = url.searchParams.get('vendedor_id')
          ? [{ id: cli, nombre: 'Mi Cliente', rif_cedula: 'J-1' }]
          : [{ id: cliAjeno, nombre: 'Cliente Empresa', rif_cedula: 'J-99' }]
      } else if (tabla === 'notas_despacho') {
        filas = [
          { id: despOtroVendedor, numero: 10, cotizacion_id: null, cliente_id: cli, vendedor_id: otro, estado: 'entregada', creado_en: '2026-11-01T10:00:00Z', total_usd: 100, forma_pago: '[]' },
          { id: despGuardia, numero: 11, cotizacion_id: null, cliente_id: cliAjeno, vendedor_id: yo, estado: 'entregada', creado_en: '2026-11-01T11:00:00Z', total_usd: 200, forma_pago: '[]' },
          { id: despReasignadoAjeno, numero: 12, cotizacion_id: null, cliente_id: cli, vendedor_id: otro, estado: 'entregada', creado_en: '2026-11-01T12:00:00Z', total_usd: 300, forma_pago: '[]' },
          { id: despSinComisionAun, numero: 13, cotizacion_id: null, cliente_id: cli, vendedor_id: yo, estado: 'despachada', creado_en: '2026-11-01T13:00:00Z', total_usd: 80, forma_pago: '[{"metodo":"Cta por cobrar"}]' },
        ]
      } else if (tabla === 'comisiones') {
        filas = [
          { despachoid: despOtroVendedor, vendedorid: yo, totalcomision: 3, calculo_evidencia: null },
          { despachoid: despGuardia, vendedorid: yo, totalcomision: 4, calculo_evidencia: { split_designado_id: yo } },
          { despachoid: despReasignadoAjeno, vendedorid: otro, totalcomision: 9, calculo_evidencia: null },
        ]
      } else if (tabla === 'usuarios') {
        filas = [{ id: otro, nombre: 'María' }]
      }
      return new Response(JSON.stringify(filas), { status: 200 })
    }))

    const body = await (await pedir('desde=2026-10-30&hasta=2026-11-05')).json()
    // Incluye 10 (otro vendedor a mi cliente), 11 (guardia sábado en cliente ajeno) y 13 (mi cliente sin comisión aún).
    // Excluye 12 (cliente reasignado cuya comisión pertenece solo a otro vendedor).
    expect(body.despachos.map(d => d.numero)).toEqual([10, 11, 13])
    expect(body.despachos[0]).toMatchObject({ numero: 10, atendidoPor: 'María', esGuardiaSabado: false, origenComision: 'otro_vendedor', comisionUsd: 3 })
    expect(body.despachos[1]).toMatchObject({ numero: 11, cliente: 'Cliente Empresa', atendidoPor: null, esGuardiaSabado: true, origenComision: 'guardia_sabado', comisionUsd: 4 })
    expect(body.despachos[2]).toMatchObject({ numero: 13, atendidoPor: null, esGuardiaSabado: false, origenComision: 'propia', comisionUsd: 0 })
    expect(body.resumen.comisionUsd).toBe(7)
    expect(body.resumen.totalUsd).toBe(380)
  })

  it('otros roles no pueden usarlo', async () => {
    for (const rol of ['jefe', 'administracion', 'logistica', 'desarrollador']) {
      auth(rol)
      expect((await pedir('desde=2026-10-30&hasta=2026-11-05')).status).toBe(403)
    }
  })

  it('rango inválido → 400 sin consultar la base', async () => {
    auth('vendedor')
    expect((await pedir('desde=2026-11-05&hasta=2026-10-01')).status).toBe(400)
    expect((await pedir('hasta=2026-10-01')).status).toBe(400)
    expect(llamadas).toHaveLength(0)
  })

  it('sin sesión de operador → responde el error de autenticación', async () => {
    validateOperator.mockResolvedValue({ error: new Response('{}', { status: 401 }) })
    expect((await pedir('desde=2026-10-30&hasta=2026-11-05')).status).toBe(401)
  })
})
