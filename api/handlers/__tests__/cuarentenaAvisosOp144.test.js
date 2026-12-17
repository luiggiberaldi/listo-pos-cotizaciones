// api/handlers/__tests__/cuarentenaAvisosOp144.test.js
// OP-2026-144: verifica que handleAvisosCuarentenaVendedor consulte `ts` en `auditoria`
// (no `creado_en`, columna inexistente que generaba 84 errores/día en postgres_logs)
// y devuelva `creado_en` en la respuesta JSON para compatibilidad con la pantalla.
import { describe, it, expect, vi, afterEach } from 'vitest'

vi.mock('../../lib/auth.js', () => ({
  verifyAuth: vi.fn(),
  validateOperator: vi.fn(async () => ({
    user: { id: 'cuenta-1' },
    operador: { id: 'vend-1', nombre: 'Vendedor Demo', rol: 'vendedor' },
    headers: { apikey: 'k', Authorization: 'Bearer k' },
  })),
}))

const { handleAvisosCuarentenaVendedor } = await import('../clientes.js')

describe('OP-2026-144 — Avisos de cuarentena usan columna auditoria.ts', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('consulta auditoria filtrando y ordenando por ts (sin creado_en) y mapea creado_en: r.ts', async () => {
    let calledUrl = ''
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      calledUrl = String(url)
      return new Response(
        JSON.stringify([
          {
            id: 'aud-1',
            accion: 'APROBAR_CLIENTE_CUARENTENA',
            usuario_nombre: 'Admin Demo',
            descripcion: 'Cliente activado',
            meta: { nombre: 'Ferretería Sol', rif_cedula: 'J-12345678', motivo: 'Verificado' },
            ts: '2026-12-17T14:00:00.000Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })

    const req = new Request('https://worker.test/api/clientes/cuarentena/avisos')
    const res = await handleAvisosCuarentenaVendedor(req, { SUPABASE_URL: 'https://supa.test' })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(calledUrl).toContain('/rest/v1/auditoria?')
    expect(calledUrl).toContain('&ts=gte.')
    expect(calledUrl).toContain('&order=ts.desc')
    expect(calledUrl).toContain('&select=id,accion,usuario_nombre,descripcion,meta,ts')
    expect(calledUrl).not.toContain('creado_en')

    expect(body.avisos).toEqual([
      {
        id: 'aud-1',
        accion: 'aprobado',
        decidido_por: 'Admin Demo',
        cliente_nombre: 'Ferretería Sol',
        rif_cedula: 'J-12345678',
        motivo: 'Verificado',
        descripcion: 'Cliente activado',
        creado_en: '2026-12-17T14:00:00.000Z',
      },
    ])
  })
})
