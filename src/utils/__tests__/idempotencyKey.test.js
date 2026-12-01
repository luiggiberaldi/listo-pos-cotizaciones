import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  generarUuidSeguro,
  crearGeneradorClaveIdempotente,
  claveDeterministica,
} from '../idempotencyKey.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ROOT = resolve(import.meta.dirname, '..', '..', '..')

describe('idempotencyKey (OP-2026-128 / N29 + N43)', () => {
  it('generarUuidSeguro genera UUID válidos y únicos', () => {
    const a = generarUuidSeguro()
    const b = generarUuidSeguro()
    expect(a).toMatch(UUID_RE)
    expect(b).toMatch(UUID_RE)
    expect(a).not.toBe(b)
  })

  it('crearGeneradorClaveIdempotente reutiliza la clave con la misma firma y cambia al variar o limpiar', () => {
    const gen = crearGeneradorClaveIdempotente()
    const payload = { origen: 'A', destino: 'B', cantidad: 5 }

    const k1 = gen.resolver(payload)
    const k2 = gen.resolver({ ...payload })
    expect(k1).toMatch(UUID_RE)
    expect(k2).toBe(k1)

    // Si cambia el contenido, genera una clave distinta
    const k3 = gen.resolver({ ...payload, cantidad: 6 })
    expect(k3).toMatch(UUID_RE)
    expect(k3).not.toBe(k1)

    // Al limpiar esa firma, el siguiente envío genera una nueva clave
    gen.limpiar({ ...payload, cantidad: 6 })
    const k4 = gen.resolver({ ...payload, cantidad: 6 })
    expect(k4).toMatch(UUID_RE)
    expect(k4).not.toBe(k3)

    // Al reiniciar, limpia sin importar la firma
    gen.reiniciar()
    const k5 = gen.resolver({ ...payload, cantidad: 6 })
    expect(k5).not.toBe(k4)
  })

  it('claveDeterministica genera el mismo UUID estable para la misma fila CSV', async () => {
    const fila = JSON.stringify({ nombre: 'Cabilla 3/8', stock_actual: 10 })
    const k1 = await claveDeterministica('importar-csv:' + fila)
    const k2 = await claveDeterministica('importar-csv:' + fila)
    const k3 = await claveDeterministica('importar-csv:' + JSON.stringify({ nombre: 'Cabilla 1/2', stock_actual: 10 }))

    expect(k1).toMatch(UUID_RE)
    expect(k1).toBe(k2)
    expect(k1).not.toBe(k3)
  })

  it('las pantallas y hooks críticos envían Idempotency-Key / idempotencyKey (N29 + N43)', () => {
    const archivos = [
      'src/components/inventario/ModalTransformacion.jsx',
      'src/components/inventario/IngresoLoteHubModal.jsx',
      'src/components/inventario/ImportadorModal.jsx',
      'src/components/despachos/DevolucionParcialModal.jsx',
      'src/components/clientes/FichaClienteModal.jsx',
      'src/hooks/useDespachos.js',
      'src/hooks/useInventario.js',
      'src/hooks/useMovimientosInventario.js',
    ]

    for (const rel of archivos) {
      const src = readFileSync(resolve(ROOT, rel), 'utf8')
      expect(src, `Falta idempotencyKey en ${rel}`).toContain('idempotencyKey')
    }

    const movHook = readFileSync(resolve(ROOT, 'src/hooks/useMovimientosInventario.js'), 'utf8')
    expect(movHook).toContain('idempotencyKey || crypto.randomUUID()')
  })
})
