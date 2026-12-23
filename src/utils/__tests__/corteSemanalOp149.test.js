// src/utils/__tests__/corteSemanalOp149.test.js
// Regresión OP-2026-149: verifica que getCorteSemanalRange muestre el corte EN CURSO
// (último viernes → hoy) de sábado a jueves y el corte recién cerrado (viernes anterior → jueves)
// los viernes (día de pago), además de mostrar las fechas activas en DateRangeSelector.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { getCorteSemanalRange } from '../dateHelpers'

const fecha = (iso) => new Date(`${iso}T12:00:00`)

describe('OP-2026-149 — getCorteSemanalRange (corte en curso sáb–jue / recién cerrado en viernes)', () => {
  it('en miércoles 2026-12-23 devuelve el corte en curso 2026-12-18 → 2026-12-23', () => {
    const r = getCorteSemanalRange(0, fecha('2026-12-23'))
    expect(r.from).toBe('2026-12-18')
    expect(r.to).toBe('2026-12-23')
    expect(r.prevFrom).toBe('2026-12-11')
    expect(r.prevTo).toBe('2026-12-17')
  })

  it('en sábado 2026-12-19 arranca el nuevo corte 2026-12-18 → 2026-12-19', () => {
    const r = getCorteSemanalRange(0, fecha('2026-12-19'))
    expect(r.from).toBe('2026-12-18')
    expect(r.to).toBe('2026-12-19')
  })

  it('en domingo 2026-12-20, lunes 21 y martes 22 sigue acumulando desde el viernes 18', () => {
    expect(getCorteSemanalRange(0, fecha('2026-12-20'))).toMatchObject({ from: '2026-12-18', to: '2026-12-20' })
    expect(getCorteSemanalRange(0, fecha('2026-12-21'))).toMatchObject({ from: '2026-12-18', to: '2026-12-21' })
    expect(getCorteSemanalRange(0, fecha('2026-12-22'))).toMatchObject({ from: '2026-12-18', to: '2026-12-22' })
  })

  it('en jueves 2026-12-24 ya completa los 7 días (2026-12-18 → 2026-12-24)', () => {
    const r = getCorteSemanalRange(0, fecha('2026-12-24'))
    expect(r.from).toBe('2026-12-18')
    expect(r.to).toBe('2026-12-24')
  })

  it('en viernes 2026-12-25 (día de pago) conserva el corte recién cerrado 2026-12-18 → 2026-12-24', () => {
    const r = getCorteSemanalRange(0, fecha('2026-12-25'))
    expect(r.from).toBe('2026-12-18')
    expect(r.to).toBe('2026-12-24')
    expect(r.prevFrom).toBe('2026-12-11')
    expect(r.prevTo).toBe('2026-12-17')
  })

  it('offset -1 siempre devuelve el corte anterior completo de 7 días (viernes → jueves)', () => {
    const rMie = getCorteSemanalRange(-1, fecha('2026-12-23'))
    expect(rMie.from).toBe('2026-12-11')
    expect(rMie.to).toBe('2026-12-17')

    const rVie = getCorteSemanalRange(-1, fecha('2026-12-25'))
    expect(rVie.from).toBe('2026-12-11')
    expect(rVie.to).toBe('2026-12-17')
  })

  it('DateRangeSelector muestra el período activo y avisa si hay fechas personalizadas sin aplicar', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/reportes/DateRangeSelector.jsx'),
      'utf8',
    )
    expect(src).toContain('Período activo:')
    expect(src).toContain('Sin aplicar · pulsa Aceptar')
    expect(src).toContain('Aplicar rango')
  })
})
