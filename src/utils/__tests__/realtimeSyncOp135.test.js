// OP-2026-135: protección contra bucles infinitos de reconexión en Tiempo Real
// (SocketJoinRateLimitReached / IncreaseSubscriptionConnectionPool).
import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

vi.mock('../../services/supabase/client', () => ({ default: {} }))
vi.mock('../../store/useAuthStore', () => ({ default: () => null }))
vi.mock('../../hooks/useInventario', () => ({ INVENTARIO_KEY: ['inventario'] }))
vi.mock('../../hooks/useDespachos', () => ({ DESPACHOS_KEY: ['despachos'] }))
vi.mock('../../hooks/useComisiones', () => ({ COMISIONES_KEY: ['comisiones'] }))

const {
  TABLAS_LAZY,
  RECONNECT_BACKOFF_MS,
  MAX_RECONNECT_ATTEMPTS,
  computeReconnectDelay,
} = await import('../../hooks/useRealtimeSync')

const hookSource = fs.readFileSync(
  path.resolve(process.cwd(), 'src/hooks/useRealtimeSync.js'),
  'utf8',
)

describe('OP-2026-135 — reconexión segura en Tiempo Real (sin bucle infinito)', () => {
  it('la espera entre reintentos crece de forma progresiva (5s → 15s → 30s → 60s)', () => {
    expect(RECONNECT_BACKOFF_MS).toEqual([5000, 15000, 30000, 60000])
    expect(computeReconnectDelay(0, () => 0.5)).toBe(5000)
    expect(computeReconnectDelay(1, () => 0.5)).toBe(15000)
    expect(computeReconnectDelay(2, () => 0.5)).toBe(30000)
    expect(computeReconnectDelay(3, () => 0.5)).toBe(60000)
    expect(computeReconnectDelay(10, () => 0.5)).toBe(60000)
  })

  it('aplica variación aleatoria (±20 %) para evitar avalancha simultánea de reconexiones', () => {
    expect(computeReconnectDelay(0, () => 0)).toBe(4000)
    expect(computeReconnectDelay(0, () => 1)).toBe(6000)
    expect(computeReconnectDelay(3, () => 0)).toBe(48000)
    expect(computeReconnectDelay(3, () => 1)).toBe(72000)
  })

  it('limita el máximo de reintentos automáticos consecutivos', () => {
    expect(MAX_RECONNECT_ATTEMPTS).toBeGreaterThanOrEqual(3)
    expect(MAX_RECONNECT_ATTEMPTS).toBeLessThanOrEqual(10)
  })

  it('no suscribe comisiones en postgres_changes (no existe en la publicación supabase_realtime)', () => {
    expect(TABLAS_LAZY.map(t => t.tabla)).not.toContain('comisiones')
  })

  it('limpia la referencia del canal ANTES de removeChannel y pausa si la pestaña está oculta', () => {
    const idxNull = hookSource.indexOf('refObj.current = null')
    const idxRemove = hookSource.indexOf('supabase.removeChannel(prev)')
    expect(idxNull).toBeGreaterThan(-1)
    expect(idxRemove).toBeGreaterThan(idxNull)

    expect(hookSource).toContain("document.visibilityState === 'hidden'")
    expect(hookSource).toContain("status === 'SUBSCRIBED'")
    expect(hookSource).toContain("window.addEventListener('online', resumePausedChannels)")
    expect(hookSource).toContain('resumePausedChannels()')
  })
})
