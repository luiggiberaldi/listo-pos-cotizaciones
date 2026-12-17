// src/utils/__tests__/egressAhorroOp143.test.js
// Pruebas OP-2026-143: ahorro profundo de PostgREST Egress (Nivel 1 + Nivel 2).
import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

vi.mock('../../services/supabase/client', () => ({ default: {} }))
vi.mock('../../store/useAuthStore', async () => {
  const actual = await vi.importActual('../../store/useAuthStore')
  return actual
})
vi.mock('../../hooks/useInventario', () => ({ INVENTARIO_KEY: ['inventario'] }))
vi.mock('../../hooks/useDespachos', () => ({ DESPACHOS_KEY: ['despachos'] }))
vi.mock('../../hooks/useComisiones', () => ({ COMISIONES_KEY: ['comisiones'] }))

const {
  ENTIDAD_KEYS,
  BROADCAST_DEDUP_MS,
  debeOmitirPorBroadcastReciente,
  despachoCambioStock,
} = await import('../../hooks/useRealtimeSync')

const { construirFiltroBusquedaClientes } = await import('../../../api/handlers/clientes.js')
const { TRANSPORTISTA_SELECT_SELECTOR } = await import('../transportistaSchema')
const {
  CATALOGOS_COMPARTIDOS_CUENTA,
  limpiarCachePrivadaAlCambiarOperador,
} = await import('../../store/useAuthStore')

const root = process.cwd()
const leer = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

describe('OP-2026-143 — Ahorro profundo de PostgREST Egress (Nivel 1 + Nivel 2)', () => {
  describe('1. Búsqueda filtrada en Supabase (api/handlers/clientes.js)', () => {
    it('devuelve null si la búsqueda está vacía o solo tiene caracteres especiales', () => {
      expect(construirFiltroBusquedaClientes('')).toBeNull()
      expect(construirFiltroBusquedaClientes('   ')).toBeNull()
      expect(construirFiltroBusquedaClientes(',()*%')).toBeNull()
    })

    it('genera filtro or(...) tolerante a tildes e incluye rif_normalizado para un token', () => {
      const filtro = construirFiltroBusquedaClientes('Gómez')
      expect(filtro).toMatch(/^or=\(/)
      expect(filtro).toContain('nombre.ilike.*G_m_z*')
      expect(filtro).toContain('rif_normalizado.ilike.*GOMEZ*')
    })

    it('genera filtro and=(or(...),or(...)) para búsquedas de varias palabras', () => {
      const filtro = construirFiltroBusquedaClientes('Ferreteria Valencia')
      expect(filtro).toMatch(/^and=\(or\(.+\),or\(.+\)\)$/)
      expect(filtro).toContain('F_rr_t_r__')
      expect(filtro).toContain('V_l_nc__')
    })

    it('limpia caracteres peligrosos de PostgREST y normaliza RIF con guiones', () => {
      const filtro = construirFiltroBusquedaClientes('J-12345678,()')
      expect(filtro).not.toContain(',)')
      expect(filtro).toContain('rif_normalizado.ilike.*J12345678*')
    })
  })

  describe('2. Recarga inteligente de inventario y deduplicación broadcast/WAL', () => {
    it('despachos en ENTIDAD_KEYS actualiza stock_por_aprobar pero NO descarga inventario completo', () => {
      expect(ENTIDAD_KEYS.despachos).not.toContainEqual(['inventario'])
      expect(ENTIDAD_KEYS.despachos).toContainEqual(['stock_por_aprobar'])
      expect(ENTIDAD_KEYS.inventario).toContainEqual(['inventario'])
    })

    it('despachoCambioStock solo marca true cuando el stock_actual realmente pudo cambiar', () => {
      expect(despachoCambioStock({ eventType: 'INSERT', new: { estado: 'pendiente' } })).toBe(false)
      expect(despachoCambioStock({ eventType: 'INSERT', new: { estado: 'despachada' } })).toBe(true)
      expect(despachoCambioStock({ eventType: 'UPDATE', old: { estado: 'despachada' }, new: { estado: 'entregada' } })).toBe(false)
      expect(despachoCambioStock({ eventType: 'UPDATE', old: { estado: 'pendiente' }, new: { estado: 'despachada' } })).toBe(true)
      expect(despachoCambioStock({ eventType: 'UPDATE', old: { estado: 'despachada' }, new: { estado: 'anulada' } })).toBe(true)
      expect(despachoCambioStock({ eventType: 'UPDATE', old: { estado: 'pendiente', notas: 'a' }, new: { estado: 'pendiente', notas: 'b' } })).toBe(false)
      expect(despachoCambioStock({ eventType: 'UPDATE', old: { estado: 'entregada', tiene_devoluciones: false }, new: { estado: 'entregada', tiene_devoluciones: true } })).toBe(true)
      expect(despachoCambioStock({ eventType: 'DELETE' })).toBe(true)
    })

    it('debeOmitirPorBroadcastReciente omite postgres_changes repetido dentro de la ventana', () => {
      const registro = { despachos: 10_000 }
      expect(debeOmitirPorBroadcastReciente(registro, ['despachos'], 10_500)).toBe(true)
      expect(debeOmitirPorBroadcastReciente(registro, ['despachos'], 10_000 + BROADCAST_DEDUP_MS)).toBe(false)
      expect(debeOmitirPorBroadcastReciente(registro, ['cotizaciones'], 10_500)).toBe(false)
    })
  })

  describe('3. Nivel 2: Transportistas livianos y cambio de PIN sin borrar catálogos públicos', () => {
    it('TRANSPORTISTA_SELECT_SELECTOR excluye * e incluye vehiculo_habitual_id', () => {
      expect(TRANSPORTISTA_SELECT_SELECTOR).not.toBe('*')
      expect(TRANSPORTISTA_SELECT_SELECTOR).toContain('vehiculo_habitual_id')
      expect(TRANSPORTISTA_SELECT_SELECTOR).toContain('nombre')
      expect(TRANSPORTISTA_SELECT_SELECTOR).toContain('placa_chuto')
    })

    it('limpiarCachePrivadaAlCambiarOperador purga todo lo privado/por-rol y conserva solo catálogos compartidos', () => {
      let capturedPredicate = null
      const fakeQc = {
        removeQueries: ({ predicate }) => { capturedPredicate = predicate },
      }
      limpiarCachePrivadaAlCambiarOperador(fakeQc)
      expect(typeof capturedPredicate).toBe('function')

      // Privados / sensibles por rol: SIEMPRE se purgan
      for (const k of ['clientes', 'inventario', 'despachos', 'cotizaciones', 'comisiones', 'cuentas-cobrar', 'dashboard_metrics', 'usuarios', 'reporte-ventas']) {
        expect(capturedPredicate({ queryKey: [k] })).toBe(true)
        expect(CATALOGOS_COMPARTIDOS_CUENTA.has(k)).toBe(false)
      }
      // Catálogos públicos compartidos: se conservan en el cambio de PIN
      for (const k of ['transportistas', 'vehiculos', 'config_negocio', 'categorias']) {
        expect(capturedPredicate({ queryKey: [k] })).toBe(false)
      }
    })
  })

  describe('4. Guardias anti-regresión en hooks', () => {
    it('useDespachos y useCuentasCobrar no re-descargan la lista completa de clientes en cada movimiento', () => {
      const desp = leer('src/hooks/useDespachos.js')
      const cxc = leer('src/hooks/useCuentasCobrar.js')

      expect(desp).not.toContain("queryKey: ['clientes']")
      expect(desp).not.toMatch(/broadcastEntidad\([^)]*'clientes'/)
      expect(cxc).not.toContain('queryKey: CLIENTES_KEY')
    })

    it('Despachos y Cotizaciones piden soloIds=1 al buscar clientes por texto', () => {
      const desp = leer('src/hooks/useDespachos.js')
      const cot = leer('src/hooks/useCotizaciones.js')
      expect(desp).toContain('&soloIds=1')
      expect(cot).toContain('&soloIds=1')
    })

    it('useTransportistas usa selector liviano en modo !paginado y caché de 30 min', () => {
      const tr = leer('src/hooks/useTransportistas.js')
      expect(tr).toContain('paginado ? TRANSPORTISTA_SELECT_ALL : TRANSPORTISTA_SELECT_SELECTOR')
      expect(tr).toContain('staleTime: 1000 * 60 * 30')
    })
  })
})
