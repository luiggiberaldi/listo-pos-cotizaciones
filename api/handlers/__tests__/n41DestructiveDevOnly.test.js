import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

vi.mock('../../lib/auth.js', () => ({
  verifyAuth: vi.fn(),
  verifySupervisor: vi.fn(),
  verifyAdminRole: vi.fn(),
  verifyPrivileged: vi.fn(),
  supaServiceHeaders: vi.fn(() => ({ apikey: 'k', Authorization: 'Bearer k', 'Content-Type': 'application/json' })),
  SUPER_ADMIN_UUID: '00000000-0000-0000-0000-000000000000',
  validateOperator: vi.fn(),
  invalidateOperatorCache: vi.fn(),
}))

import { validateOperator } from '../../lib/auth.js'
import {
  handleRestore,
  handleResetOperacional,
  handleTesterClearAll,
  handleTesterSeedDemo,
  handleTesterStressSeed,
} from '../admin.js'

const ENV = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_KEY: 'service-key',
}

const ROOT = resolve(import.meta.dirname, '..', '..', '..')

function req(body = {}) {
  return new Request('https://app.test/api/admin/destructive', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function authAs(rol) {
  return {
    user: { id: '11111111-1111-4111-8111-111111111111', operator_id: '22222222-2222-4222-8222-222222222222' },
    operador: { id: '22222222-2222-4222-8222-222222222222', cuenta_id: '11111111-1111-4111-8111-111111111111', rol, nombre: `Op ${rol}` },
    headers: { apikey: 'k', Authorization: 'Bearer k', 'Content-Type': 'application/json' },
    ip: '127.0.0.1',
  }
}

describe('N41 / OP-2026-129 — Herramientas destructivas solo para desarrollador', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const handlers = [
    ['handleRestore', handleRestore],
    ['handleResetOperacional', handleResetOperacional],
    ['handleTesterClearAll', handleTesterClearAll],
    ['handleTesterSeedDemo', handleTesterSeedDemo],
    ['handleTesterStressSeed', handleTesterStressSeed],
  ]

  const rolesBloqueados = ['jefe', 'administracion', 'supervisor', 'vendedor', 'logistica']

  for (const [nombre, handler] of handlers) {
    it(`${nombre} rechaza con 403 a jefe, administracion, supervisor, vendedor y logistica sin llamar a Supabase`, async () => {
      const fetchMock = vi.fn()
      vi.stubGlobal('fetch', fetchMock)

      for (const rol of rolesBloqueados) {
        validateOperator.mockResolvedValueOnce(authAs(rol))
        const res = await handler(req({ tablas: { productos: [] }, completo: true }), ENV)
        expect(res.status, `${nombre} dejó pasar al rol ${rol}`).toBe(403)
        const data = await res.json()
        expect(data.error.toLowerCase()).toContain('desarrollador')
      }

      expect(fetchMock).not.toHaveBeenCalled()
    })
  }

  it('handleRestore sí permite continuar al rol desarrollador (valida payload en vez de 403)', async () => {
    validateOperator.mockResolvedValueOnce(authAs('desarrollador'))
    const res = await handleRestore(req({}), ENV)
    expect(res.status).toBe(400)
  })

  it('ConfiguracionView oculta "Importar backup" a cualquier rol que no sea desarrollador', () => {
    const src = readFileSync(resolve(ROOT, 'src/views/ConfiguracionView.jsx'), 'utf8')
    expect(src).toMatch(/\{esDesarrollador && \(\s*<>\s*<input ref=\{restoreInputRef\}/)
    expect(src).toContain('{esDesarrollador && confirmRestore && (')
  })
})
