// src/utils/__tests__/reporteVendedoresDescuentosOp147.test.js
// Regresión OP-2026-147: evita que Reporte de Vendedores falle con
// "TypeError: descuentos is not iterable" al pasar un número en lugar del arreglo
// de descuentos del despacho, y verifica que ambos reportes pidan id y despacho_item_id.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

let capturedQueryOptions = null

vi.mock('@tanstack/react-query', () => ({
  keepPreviousData: Symbol('keepPreviousData'),
  useQuery: (opts) => {
    capturedQueryOptions = opts
    return { data: null, isLoading: false, isError: false }
  },
}))

vi.mock('../../store/useAuthStore', () => ({
  default: () => ({
    perfil: { id: 'u-jefe', rol: 'jefe', nombre: 'Gabi' },
  }),
}))

vi.mock('../../hooks/useComisiones', () => ({
  fetchComisionesTodas: vi.fn(async () => ({ data: [] })),
}))

const mockRpc = vi.fn()
const mockFrom = vi.fn()

vi.mock('../../services/supabase/client', () => ({
  default: {
    rpc: (...args) => mockRpc(...args),
    from: (...args) => mockFrom(...args),
  },
}))

function createChain(rows) {
  const result = { data: rows, error: null }
  const chain = {
    select: vi.fn(() => chain),
    in: vi.fn(() => chain),
    gte: vi.fn(() => chain),
    lte: vi.fn(() => chain),
    order: vi.fn(() => chain),
    range: vi.fn(() => Promise.resolve(result)),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  }
  return chain
}

describe('OP-2026-147 — Reporte de Vendedores y emparejamiento de descuentos', () => {
  beforeEach(() => {
    capturedQueryOptions = null
    mockRpc.mockReset()
    mockFrom.mockReset()
  })

  it('useReporteVendedores carga despachos con artículos y resta descuentos en Top Productos sin fallar', async () => {
    const despachosHoy = [
      {
        despacho_id: 'desp-1',
        despacho_numero: 5501,
        cotizacion_id: 'cot-1',
        fecha: '2026-12-23T14:00:00Z',
        estado: 'entregada',
        asesor_id: 'vend-1',
        cliente_nombre: 'Constructora Demo',
        venta_neta_usd: 75,
        descuento_usd: 25,
        forma_pago: [{ metodo: 'Efectivo', monto: 75 }],
      },
    ]

    let rpcCall = 0
    mockRpc.mockImplementation(() => {
      rpcCall++
      return createChain(rpcCall === 1 ? despachosHoy : [])
    })

    mockFrom.mockImplementation((table) => {
      if (table === 'usuarios') {
        return createChain([
          {
            id: 'vend-1',
            nombre: 'Carlos Ventas',
            codigo: 'V-01',
            color: '#2563eb',
            activo: true,
            rol: 'vendedor',
            markup_pct: null,
            comision_pct: 3,
            comision_pct_cabilla: 2,
            es_externo: false,
          },
        ])
      }
      if (table === 'cotizaciones') {
        return createChain([
          { id: 'cot-1', vendedor_id: 'vend-1', estado: 'aceptada', total_usd: 100, creado_en: '2026-12-23T13:00:00Z' },
        ])
      }
      if (table === 'notas_despacho_items') {
        return createChain([
          {
            id: 'ndi-1',
            despacho_id: 'desp-1',
            producto_id: 'prod-1',
            nombre_snap: 'Cabilla 1/2',
            codigo_snap: 'CAB-12',
            cantidad: 10,
            precio_unit_usd: 10,
            total_linea_usd: 100,
            origen: 'inventario',
            es_prestamo: false,
            producto: { categoria: 'Cabillas' },
          },
        ])
      }
      if (table === 'despacho_descuentos') {
        return createChain([
          {
            despacho_id: 'desp-1',
            despacho_item_id: 'ndi-1',
            cotizacion_item_id: null,
            monto_usd: 25,
          },
        ])
      }
      return createChain([])
    })

    const { useReporteVendedores } = await import('../../hooks/useReporteVendedores')
    useReporteVendedores({
      from: '2026-12-23',
      to: '2026-12-23',
      prevFrom: '2026-12-22',
      prevTo: '2026-12-22',
    })

    expect(capturedQueryOptions?.queryFn).toBeTypeOf('function')
    const resultado = await capturedQueryOptions.queryFn()

    expect(resultado.porVendedor).toHaveLength(1)
    expect(resultado.porVendedor[0].totalUsd).toBe(75)
    expect(resultado.porVendedor[0].topProductos).toHaveLength(1)
    expect(resultado.porVendedor[0].topProductos[0].nombre).toBe('Cabilla 1/2')
    expect(resultado.porVendedor[0].topProductos[0].totalUsd).toBe(75)
  })

  it('useReporteVendedores y useReporteVentas solicitan id y despacho_item_id para emparejar descuentos', () => {
    const root = path.resolve(process.cwd())
    const vendedoresSrc = fs.readFileSync(path.join(root, 'src/hooks/useReporteVendedores.js'), 'utf8')
    const ventasSrc = fs.readFileSync(path.join(root, 'src/hooks/useReporteVentas.js'), 'utf8')

    for (const src of [vendedoresSrc, ventasSrc]) {
      expect(src).toMatch(/\.from\('notas_despacho_items'\)[\s\S]*?\.select\('id,\s*despacho_id/)
      expect(src).toMatch(/\.from\('despacho_descuentos'\)[\s\S]*?\.select\('despacho_id,\s*despacho_item_id,\s*cotizacion_item_id,\s*monto_usd'\)/)
    }

    expect(vendedoresSrc).not.toMatch(/aplicarDescuentosItems\([\s\S]*?Number\(d\.descuento_usd/)
  })
})
