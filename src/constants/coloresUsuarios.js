// src/constants/coloresUsuarios.js
// Paleta oficial de colores para trabajadores (OP-2026-130)
// 12 colores originales + 8 tonos nuevos bien diferenciados y legibles sobre fondo blanco y oscuro.

export const COLORES_VENDEDOR_PALETA = [
  // 12 colores originales
  { hex: '#DC2626', nombre: 'Rojo vivo' },
  { hex: '#EA580C', nombre: 'Naranja fuerte' },
  { hex: '#CA8A04', nombre: 'Ámbar oscuro' },
  { hex: '#16A34A', nombre: 'Verde esmeralda' },
  { hex: '#0D9488', nombre: 'Teal profundo' },
  { hex: '#0284C7', nombre: 'Azul cielo' },
  { hex: '#2563EB', nombre: 'Azul real' },
  { hex: '#7C3AED', nombre: 'Violeta' },
  { hex: '#A21CAF', nombre: 'Magenta púrpura' },
  { hex: '#DB2777', nombre: 'Rosa fuerte' },
  { hex: '#9F1239', nombre: 'Carmesí' },
  { hex: '#4D7C0F', nombre: 'Verde oliva' },
  // 8 colores nuevos (OP-2026-130)
  { hex: '#78350F', nombre: 'Café chocolate' },
  { hex: '#1E3A8A', nombre: 'Azul marino' },
  { hex: '#065F46', nombre: 'Verde bosque' },
  { hex: '#0E7490', nombre: 'Azul petróleo' },
  { hex: '#581C87', nombre: 'Berenjena oscuro' },
  { hex: '#334155', nombre: 'Gris carbón' },
  { hex: '#9A3412', nombre: 'Terracota ladrillo' },
  { hex: '#57534E', nombre: 'Gris piedra cálido' },
]

export const COLORES_VENDEDOR = COLORES_VENDEDOR_PALETA.map(c => c.hex)

export const COLOR_NOMBRES = Object.fromEntries(
  COLORES_VENDEDOR_PALETA.map(c => [c.hex, c.nombre])
)

// Colores fijos reservados por rol o condición (no compiten con la paleta libre)
export const COLOR_PLATEADO = '#E2E8F0' // Administración y Logística
export const COLOR_DORADO   = '#B8860B' // Jefe
export const COLOR_EXTERNO  = '#D97706' // Vendedor Externo (bronce)

export const ROLES_COLOR_FIJO  = ['administracion', 'logistica', 'jefe']
export const ROLES_COLOR_LIBRE = ['vendedor', 'vendedor_sin_comision', 'supervisor']

export function esColorFijoPorRolOCondicion(rol, esExterno = false) {
  return ROLES_COLOR_FIJO.includes(rol) || !!esExterno
}

/**
 * Devuelve los colores actualmente ocupados de la paleta libre.
 * Solo cuentan trabajadores ACTIVOS con rol de color libre que NO sean vendedores externos
 * (los externos usan bronce fijo y los inactivos liberan su color).
 */
export function obtenerColoresUsados(usuarios = []) {
  return usuarios
    .filter(u =>
      u &&
      u.activo !== false &&
      ROLES_COLOR_LIBRE.includes(u.rol) &&
      !u.es_externo &&
      u.color
    )
    .map(u => u.color)
}

export function primerColorDisponible(coloresUsados = []) {
  return COLORES_VENDEDOR.find(c => !coloresUsados.includes(c)) ?? null
}

/**
 * Oscurecimiento proporcional para el avatar de inicio de sesión.
 * Mantiene el matiz real de los tonos profundos (café, marino, bosque, berenjena, carbón)
 * sobre el fondo oscuro del login sin que colapsen a negro puro.
 */
export function calcularVariantesAvatarHex(hex) {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  const scale = (v, factor) => Math.max(0, Math.min(255, Math.round(v * factor)))
  const from   = `rgb(${scale(r, 0.88)},${scale(g, 0.88)},${scale(b, 0.88)})`
  const to     = `rgb(${scale(r, 0.62)},${scale(g, 0.62)},${scale(b, 0.62)})`
  const shadow = `rgb(${scale(r, 0.42)},${scale(g, 0.42)},${scale(b, 0.42)})`
  const glow   = `rgba(${r},${g},${b},0.3)`
  const border = `rgba(${Math.min(r + 55, 255)},${Math.min(g + 55, 255)},${Math.min(b + 55, 255)},0.55)`
  return { from, to, border, shadow, shadowGlow: glow, accent: hex }
}
