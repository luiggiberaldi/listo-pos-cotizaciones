// api/handlers/__tests__/noMoverComisionesEmpresaOp150.test.js
// Regresión OP-2026-150: asegura que ni el servidor ni las pantallas de reasignación
// permitan transferir comisiones sin pagar a un usuario vendedor_sin_comision (EMPRESA).
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(process.cwd())

describe('OP-2026-150 — Candado para nunca mover comisiones a EMPRESA (vendedor_sin_comision)', () => {
  it('api/handlers/clientes.js fuerza moverComisiones = false cuando el destino es vendedor_sin_comision', () => {
    const src = fs.readFileSync(path.join(ROOT, 'api/handlers/clientes.js'), 'utf8')
    expect(src).toContain('async function esDestinoSinComision(')
    expect(src).toContain("u?.rol === 'vendedor_sin_comision' && !u?.es_externo")
    const matches = src.match(/const moverComisiones = destinoSinComision \? false : body\.moverComisiones !== false;/g) || []
    expect(matches.length).toBeGreaterThanOrEqual(2)
  })

  it('ReasignacionModal.jsx y UsuariosView.jsx bloquean el traspaso de comisiones cuando el destino es vendedor_sin_comision', () => {
    const modalSrc = fs.readFileSync(path.join(ROOT, 'src/components/clientes/ReasignacionModal.jsx'), 'utf8')
    const bulkSrc = fs.readFileSync(path.join(ROOT, 'src/views/UsuariosView.jsx'), 'utf8')

    expect(modalSrc).toContain("destinoObj?.rol === 'vendedor_sin_comision' && !destinoObj?.es_externo")
    expect(modalSrc).toContain('no genera comisiones: se quedarán con el vendedor anterior y nunca se transfieren')

    expect(bulkSrc).toContain("destinoObj?.rol === 'vendedor_sin_comision' && !destinoObj?.es_externo")
    expect(bulkSrc).toContain('no genera comisiones: las comisiones anteriores se quedan con el vendedor actual y nunca se transfieren')
  })
})
