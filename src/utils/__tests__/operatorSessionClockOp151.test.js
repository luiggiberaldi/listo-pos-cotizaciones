// src/utils/__tests__/operatorSessionClockOp151.test.js
// Arnés de pruebas OP-2026-151: verifica los 7 escenarios de reloj desfasado y
// los 5 guardarraíles en src/services/operatorSession.js y api/lib/operatorSession.js.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const HEX64_A = 'a'.repeat(64)
const HEX64_B = 'b'.repeat(64)
const ACCOUNT_ID = '74dd6821-963d-406e-8621-47352e0df27e'
const OPERATOR_ID = 'b39c4663-e132-4d9f-8bd9-bca697831278'
const HOUR = 60 * 60 * 1000

function createMemoryStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  }
}

describe('OP-2026-151 — Sesión tolerante a reloj desfasado + 5 guardarraíles', () => {
  let mod
  let storage

  beforeEach(async () => {
    vi.useFakeTimers()
    storage = createMemoryStorage()
    vi.stubGlobal('localStorage', storage)
    vi.resetModules()
    mod = await import('../../services/operatorSession')
    mod.clearOperatorSession()
  })

  afterEach(() => {
    mod?.clearOperatorSession()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('1. Caso Gabi (+11h 30m adelantado en Windows): sesión sigue viva y requireOperatorSession no falla', () => {
    const serverRealMs = Date.parse('2026-12-23T15:23:58.000Z')
    const laptopAdelantadaMs = serverRealMs + 11.5 * HOUR
    vi.setSystemTime(laptopAdelantadaMs)

    const session = {
      token: HEX64_A,
      id: HEX64_B,
      serverNow: new Date(serverRealMs).toISOString(),
      expiresAt: new Date(serverRealMs + 12 * HOUR).toISOString(),
    }

    mod.setOperatorSession(session, { accountId: ACCOUNT_ID, operatorId: OPERATOR_ID })
    expect(mod.requireOperatorSession().operatorId).toBe(OPERATOR_ID)

    // Avanza 1 hora real: sin el arreglo ya habría vencido (11.5h + 1h > 12h), con el arreglo sigue viva
    vi.advanceTimersByTime(1 * HOUR)
    expect(mod.requireOperatorSession().operatorId).toBe(OPERATOR_ID)
  })

  it('2. Reloj adelantado +24h: dura exactamente sus 12h reales y vence al cumplirse las 12h', () => {
    const serverRealMs = Date.parse('2026-12-23T15:00:00.000Z')
    vi.setSystemTime(serverRealMs + 24 * HOUR)

    mod.setOperatorSession({
      token: HEX64_A,
      id: HEX64_B,
      serverNow: new Date(serverRealMs).toISOString(),
      expiresAt: new Date(serverRealMs + 12 * HOUR).toISOString(),
    }, { accountId: ACCOUNT_ID, operatorId: OPERATOR_ID })

    // A las 11h 59m sigue activa (incluso tras restaurar de localStorage)
    vi.advanceTimersByTime(11 * HOUR + 59 * 60 * 1000)
    expect(mod.getOperatorSession()).not.toBeNull()
    mod.clearOperatorSession({ removeStorage: false })
    expect(mod.restoreOperatorSession(ACCOUNT_ID)).not.toBeNull()

    // 2 minutos después (12h 01m reales) expira automáticamente
    vi.advanceTimersByTime(2 * 60 * 1000)
    expect(mod.getOperatorSession()).toBeNull()
    expect(() => mod.requireOperatorSession()).toThrow(/PIN/i)
  })

  it('3. Reloj atrasado -11h: vence exactamente a las 12h reales (no se estira a 23h)', () => {
    const serverRealMs = Date.parse('2026-12-23T15:00:00.000Z')
    vi.setSystemTime(serverRealMs - 11 * HOUR)

    mod.setOperatorSession({
      token: HEX64_A,
      id: HEX64_B,
      serverNow: new Date(serverRealMs).toISOString(),
      expiresAt: new Date(serverRealMs + 12 * HOUR).toISOString(),
    }, { accountId: ACCOUNT_ID, operatorId: OPERATOR_ID })

    vi.advanceTimersByTime(11 * HOUR + 59 * 60 * 1000)
    expect(mod.getOperatorSession()).not.toBeNull()

    vi.advanceTimersByTime(2 * 60 * 1000)
    expect(mod.getOperatorSession()).toBeNull()
  })

  it('4. Sesión ya vencida según el servidor: se rechaza de inmediato y limpia storage', () => {
    const serverRealMs = Date.parse('2026-12-23T15:00:00.000Z')
    vi.setSystemTime(serverRealMs)

    expect(() => mod.setOperatorSession({
      token: HEX64_A,
      id: HEX64_B,
      serverNow: new Date(serverRealMs).toISOString(),
      expiresAt: new Date(serverRealMs - 1000).toISOString(),
    }, { accountId: ACCOUNT_ID, operatorId: OPERATOR_ID })).toThrow(/no es válida/i)

    expect(storage.getItem(mod.OPERATOR_STORAGE_KEY)).toBeNull()
  })

  it('5. Compatibilidad hacia atrás: sesión guardada sin clockOffsetMs/serverNow sigue funcionando', () => {
    const nowMs = Date.parse('2026-12-23T15:00:00.000Z')
    vi.setSystemTime(nowMs)

    storage.setItem(mod.OPERATOR_STORAGE_KEY, JSON.stringify({
      token: HEX64_A,
      id: HEX64_B,
      expiresAt: new Date(nowMs + 6 * HOUR).toISOString(),
      accountId: ACCOUNT_ID,
      operatorId: OPERATOR_ID,
    }))

    const restored = mod.restoreOperatorSession(ACCOUNT_ID)
    expect(restored).not.toBeNull()
    expect(restored.clockOffsetMs).toBe(0)
    expect(mod.requireOperatorSession().operatorId).toBe(OPERATOR_ID)
  })

  it('6. Defensa contra corrupción o manipulación en localStorage (NaN, >48h, TTL >12h)', () => {
    const nowMs = Date.parse('2026-12-23T15:00:00.000Z')
    vi.setSystemTime(nowMs)

    // a) clockOffsetMs texto/NaN
    storage.setItem(mod.OPERATOR_STORAGE_KEY, JSON.stringify({
      token: HEX64_A, id: HEX64_B, accountId: ACCOUNT_ID, operatorId: OPERATOR_ID,
      expiresAt: new Date(nowMs + 6 * HOUR).toISOString(),
      clockOffsetMs: 'hack',
    }))
    expect(mod.restoreOperatorSession(ACCOUNT_ID)).toBeNull()
    expect(storage.getItem(mod.OPERATOR_STORAGE_KEY)).toBeNull()

    // b) clockOffsetMs fuera de ±48h (10 días)
    storage.setItem(mod.OPERATOR_STORAGE_KEY, JSON.stringify({
      token: HEX64_A, id: HEX64_B, accountId: ACCOUNT_ID, operatorId: OPERATOR_ID,
      expiresAt: new Date(nowMs + 6 * HOUR).toISOString(),
      clockOffsetMs: 10 * 24 * HOUR,
    }))
    expect(mod.restoreOperatorSession(ACCOUNT_ID)).toBeNull()

    // c) expiresAt manipulado a 30 días en el futuro (> 12h + 5m)
    storage.setItem(mod.OPERATOR_STORAGE_KEY, JSON.stringify({
      token: HEX64_A, id: HEX64_B, accountId: ACCOUNT_ID, operatorId: OPERATOR_ID,
      expiresAt: new Date(nowMs + 30 * 24 * HOUR).toISOString(),
      clockOffsetMs: 0,
    }))
    expect(mod.restoreOperatorSession(ACCOUNT_ID)).toBeNull()
  })

  it('7. Contrato del servidor: api/lib/operatorSession.js devuelve serverNow junto con expiresAt', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'api/lib/operatorSession.js'),
      'utf8',
    )
    expect(src).toContain('const serverNow = new Date(issuedAtMs).toISOString()')
    expect(src).toContain('return { token, id, expiresAt, serverNow }')
  })
})
