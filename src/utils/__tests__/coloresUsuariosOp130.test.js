// src/utils/__tests__/coloresUsuariosOp130.test.js
import { describe, it, expect } from 'vitest'
import {
  COLORES_VENDEDOR,
  COLORES_VENDEDOR_PALETA,
  COLOR_NOMBRES,
  COLOR_DORADO,
  COLOR_PLATEADO,
  COLOR_EXTERNO,
  obtenerColoresUsados,
  primerColorDisponible,
  esColorFijoPorRolOCondicion,
  calcularVariantesAvatarHex as hexVariants,
} from '../../constants/coloresUsuarios'

function hexToRgb(h) {
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
}

function contrastOnWhite(hex) {
  const [r, g, b] = hexToRgb(hex)
  const f = c => {
    const v = c / 255
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  }
  const lum = 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  return 1.05 / (lum + 0.05)
}

describe('OP-2026-130 — Paleta ampliada y reglas de colores de trabajadores', () => {
  it('tiene 20 colores únicos, válidos y con nombre legible', () => {
    expect(COLORES_VENDEDOR_PALETA).toHaveLength(20)
    expect(COLORES_VENDEDOR).toHaveLength(20)
    expect(new Set(COLORES_VENDEDOR).size).toBe(20)

    for (const item of COLORES_VENDEDOR_PALETA) {
      expect(item.hex).toMatch(/^#[0-9A-F]{6}$/)
      expect(item.nombre.trim().length).toBeGreaterThan(2)
      expect(COLOR_NOMBRES[item.hex]).toBe(item.nombre)
    }
  })

  it('ningún color de la paleta repite los colores reservados de rol o externo', () => {
    const reservados = [COLOR_DORADO, COLOR_PLATEADO, COLOR_EXTERNO]
    for (const r of reservados) {
      expect(COLORES_VENDEDOR).not.toContain(r)
    }
  })

  it('los 8 colores nuevos tienen contraste AA (>= 4.5:1) sobre fondo blanco', () => {
    const nuevos = COLORES_VENDEDOR_PALETA.slice(12)
    expect(nuevos).toHaveLength(8)
    for (const c of nuevos) {
      expect(contrastOnWhite(c.hex)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('obtenerColoresUsados libera colores de usuarios inactivos, externos y roles fijos', () => {
    const usuarios = [
      { id: '1', rol: 'vendedor', activo: true, es_externo: false, color: '#DC2626' },
      { id: '2', rol: 'supervisor', activo: true, es_externo: false, color: '#2563EB' },
      { id: '3', rol: 'vendedor_sin_comision', activo: true, es_externo: false, color: '#78350F' },
      // Deben quedar excluidos:
      { id: '4', rol: 'vendedor', activo: false, es_externo: false, color: '#16A34A' }, // inactivo
      { id: '5', rol: 'vendedor', activo: true, es_externo: true, color: '#0D9488' },   // externo
      { id: '6', rol: 'jefe', activo: true, es_externo: false, color: COLOR_DORADO },
      { id: '7', rol: 'administracion', activo: true, es_externo: false, color: COLOR_PLATEADO },
      { id: '8', rol: 'logistica', activo: true, es_externo: false, color: COLOR_PLATEADO },
    ]

    const usados = obtenerColoresUsados(usuarios)
    expect(usados).toEqual(['#DC2626', '#2563EB', '#78350F'])
    expect(usados).not.toContain('#16A34A')
    expect(usados).not.toContain('#0D9488')
  })

  it('primerColorDisponible retorna null si los 20 colores están ocupados y el primer libre si hay espacio', () => {
    expect(primerColorDisponible(['#DC2626'])).toBe('#EA580C')
    expect(primerColorDisponible(COLORES_VENDEDOR)).toBeNull()
  })

  it('esColorFijoPorRolOCondicion detecta roles fijos y vendedores externos', () => {
    expect(esColorFijoPorRolOCondicion('jefe', false)).toBe(true)
    expect(esColorFijoPorRolOCondicion('administracion', false)).toBe(true)
    expect(esColorFijoPorRolOCondicion('logistica', false)).toBe(true)
    expect(esColorFijoPorRolOCondicion('vendedor', true)).toBe(true)
    expect(esColorFijoPorRolOCondicion('vendedor', false)).toBe(false)
    expect(esColorFijoPorRolOCondicion('supervisor', false)).toBe(false)
  })

  it('LoginAvatar hexVariants conserva tono visible (no colapsa a negro) en los 20 colores', () => {
    for (const hex of COLORES_VENDEDOR) {
      const v = hexVariants(hex)
      expect(v.from).not.toBe('rgb(0,0,0)')
      expect(v.to).not.toBe('rgb(0,0,0)')
      const nums = v.from.match(/\d+/g).map(Number)
      expect(nums[0] + nums[1] + nums[2]).toBeGreaterThan(80)
    }
  })
})
