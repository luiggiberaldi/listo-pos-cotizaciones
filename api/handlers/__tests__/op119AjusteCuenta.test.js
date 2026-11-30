// OP-2026-119: un "Ajuste de cuenta" cierra una deuda por error del sistema.
// No entró dinero, así que NUNCA debe contarse como ingreso en el cierre diario que va a Nómina y Finanzas.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const sync = readFileSync(resolve(__dirname, '../finanzas-sync.js'), 'utf8')
const auditor = readFileSync(resolve(__dirname, '../../../scripts/auditor-saldos-main.mjs'), 'utf8')

describe('OP-2026-119 · Ajuste de cuenta y alarma de pagos de más', () => {
  it('el cierre a Finanzas excluye los ajustes de cuenta como excluye los cruces', () => {
    expect(sync).toMatch(/metodoAbono\.includes\('cruce'\)[^\n]*metodoAbono\.includes\('ajuste de cuenta'\)/)
  })

  it('el auditor nocturno revisa los pagos de más y falla si aparece uno nuevo', () => {
    expect(auditor).toContain('v_cxc_pagado_de_mas')
    expect(auditor).toContain('pagadoDeMasNuevos.length > 0) ? 1 : 0')
  })
})
