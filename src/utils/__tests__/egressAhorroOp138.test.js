// src/utils/__tests__/egressAhorroOp138.test.js
// Pruebas OP-2026-138: ahorro de PostgREST Egress para el plan gratis de Supabase (5 GB/mes).
import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

vi.mock('../../services/supabase/client', () => ({ default: {} }))
vi.mock('../../store/useAuthStore', () => ({ default: () => null }))
vi.mock('../../hooks/useInventario', () => ({ INVENTARIO_KEY: ['inventario'] }))
vi.mock('../../hooks/useDespachos', () => ({ DESPACHOS_KEY: ['despachos'] }))
vi.mock('../../hooks/useComisiones', () => ({ COMISIONES_KEY: ['comisiones'] }))

const { parchearClienteEnLista } = await import('../../hooks/useRealtimeSync')

describe('OP-2026-138 — Ahorro de PostgREST Egress', () => {
  it('parchearClienteEnLista actualiza saldo y estado en memoria conservando vendedor y préstamos', () => {
    const lista = [
      { id: 'c1', nombre: 'A', saldo_pendiente: 100, saldo_a_favor: 0, activo: true, vendedor: { id: 'v1', nombre: 'Ana' }, tiene_prestamos_activos: true },
      { id: 'c2', nombre: 'B', saldo_pendiente: 50, saldo_a_favor: 10, activo: true, vendedor: { id: 'v2', nombre: 'Luis' }, tiene_prestamos_activos: false },
    ]
    const res = parchearClienteEnLista(lista, { id: 'c1', saldo_pendiente: 25, saldo_a_favor: 5 })
    expect(res).not.toBe(lista)
    expect(res[0].saldo_pendiente).toBe(25)
    expect(res[0].saldo_a_favor).toBe(5)
    expect(res[0].vendedor).toEqual({ id: 'v1', nombre: 'Ana' })
    expect(res[0].tiene_prestamos_activos).toBe(true)
    expect(res[1]).toBe(lista[1])
  })

  it('parchearClienteEnLista devuelve la misma referencia si el ID no existe', () => {
    const lista = [{ id: 'c1', nombre: 'A', saldo_pendiente: 100 }]
    expect(parchearClienteEnLista(lista, { id: 'otro', saldo_pendiente: 0 })).toBe(lista)
  })

  it('guardia anti-regresión: Inicio, Inventario y Clientes sin polling agresivo ni refetchOnWindowFocus=true', () => {
    const root = process.cwd()
    const dash = fs.readFileSync(path.join(root, 'src/hooks/useDashboardMetrics.js'), 'utf8')
    const inv = fs.readFileSync(path.join(root, 'src/hooks/useInventario.js'), 'utf8')
    const cli = fs.readFileSync(path.join(root, 'src/hooks/useClientes.js'), 'utf8')

    expect(dash).not.toContain('refetchInterval: 60000')
    expect(dash).not.toContain('refetchOnWindowFocus: true')
    expect(inv).not.toContain('refetchOnWindowFocus: true')
    expect(cli).not.toContain('45_000')
  })
})
