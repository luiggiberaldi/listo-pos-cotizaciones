// OP-2026-114 · Arnés H3 · Contrato de la pantalla Reportes → Crédito ("Por cobrar").
// Lee el código fuente (como mobileResponsiveContract077.test.js) para vigilar los
// guardarraíles. Las reglas de cada fase están como `it.todo` y se activan en la
// fase que las cumple (ver docs/plans/OP-2026-114_plan-simplificar-reporte-cxc.md).
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const leer = rel => fs.readFileSync(path.resolve(raiz, rel), 'utf8')
const vista = leer('src/views/ReportesView.jsx')
const hook = leer('src/hooks/useReportePeriodoCxC.js')

describe('H3 · guardarraíles vigentes desde la Fase 0', () => {
  it('G4 · la pestaña Crédito sigue siendo solo para gerencia', () => {
    expect(vista).toContain("const ROLES_GERENCIA = ['administracion', 'desarrollador', 'jefe']")
    expect(vista).toMatch(/\{ id: 'credito', label: '[^']+', short: '[^']+', icon: CreditCard, roles: ROLES_GERENCIA \}/)
  })

  it('G4 · la consulta sigue filtrando por vendedor si el rol no es privilegiado', () => {
    expect(hook).toContain("const esPrivilegiado = perfil?.rol === 'supervisor' || perfil?.rol === 'jefe' || perfil?.rol === 'administracion' || perfil?.rol === 'desarrollador'")
    expect(hook.match(/if \(!esPrivilegiado\)/g)?.length).toBe(3)
  })

  it('G2 · el cálculo del dinero sigue saliendo de construirReportePeriodoCxC', () => {
    expect(hook).toContain('construirReportePeriodoCxC({')
  })

  it('Las diferencias de saldo nunca se esconden: la pantalla muestra revisionesSaldoActual', () => {
    expect(vista).toContain('revisionesSaldoActual')
  })
})

// Solo el código de la pestaña (desde TabCredito hasta la pestaña siguiente).
const inicioTab = vista.indexOf('function TabCredito()')
const tab = vista.slice(inicioTab, vista.indexOf('function TabArticulosExternos', inicioTab))
// Textos que ve el usuario: lo que está entre etiquetas y en comillas de JSX/plantillas.
const textosVisibles = tab.replace(/\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '')

describe('H3 · Fase 1 (activas)', () => {
  it('P0 · el filtro de fábrica es "Todas las deudas"', () => {
    expect(tab).toContain('useState(() => rangoTodasLasDeudas(getLocalISODate()))')
    expect(vista).toContain("id: 'todasDeudas', label: 'Todas las deudas'")
    expect(tab).toContain('presetsExtra={PRESETS_POR_COBRAR}')
  })

  it('P7 · el selector de esta pestaña no ofrece Hoy, Ayer, Sábado ni Corte viernes–jueves', () => {
    expect(vista).toContain("const PRESETS_OCULTOS_POR_COBRAR = ['today', 'yesterday', 'sabado', 'commissionCut']")
    expect(tab).toContain('ocultarPresets={PRESETS_OCULTOS_POR_COBRAR}')
  })

  it('P3 · no existe la columna "Riesgo"; el estado usa estadoCliente', () => {
    expect(vista).not.toContain('function riesgoCliente')
    expect(tab).not.toMatch(/>Riesgo</)
    expect(vista).toContain('ESTADO_CXC_UI[estadoCliente(diasRestantes)]')
    expect(tab).toContain('<EstadoCxcBadge diasRestantes={c.diasRestantes} />')
    expect(tab).toContain('<EstadoCxcBadge diasRestantes={cliente.diasRestantes} />')
  })

  it('P8 · hay un solo botón de PDF (sin selector ni botones sueltos de Imprimir/Descargar)', () => {
    expect(tab).not.toContain('formato-reporte-cxc')
    expect(tab).not.toContain('aria-label="Imprimir reporte CxC"')
    expect(tab).not.toContain('aria-label="Descargar reporte CxC"')
    expect(tab.match(/aria-haspopup="menu"/g)?.length).toBe(1)
  })

  it('P10 · sin "ledger", "CxC al cierre", "COD" ni "Neto:" en textos visibles', () => {
    expect(textosVisibles).not.toMatch(/\bledger\b/i) // la palabra suelta; saldoLedger es un dato interno
    expect(textosVisibles).not.toContain('CxC al cierre')
    expect(textosVisibles).not.toMatch(/>\s*COD\s*</)
    expect(textosVisibles).not.toContain("'COD'")
    expect(textosVisibles).not.toContain('Neto:')
    expect(vista).toContain("{ id: 'credito', label: 'Por cobrar', short: 'Cobrar', icon: CreditCard, roles: ROLES_GERENCIA }")
  })

  it('P12 · sin el bloque viejo comentado ni la cifra balanceNeto', () => {
    expect(tab).not.toContain('Actividad CxC ({rango.from === rango.to')
    expect(tab).not.toContain('balanceNeto')
  })
})

describe('H3 · Fase 2 (activas)', () => {
  it('P1 · solo tres tarjetas: Te deben, Vencido y Cobrado (con resumenPorCobrar)', () => {
    expect(tab).toContain('const r = resumenPorCobrar(cxcData)')
    expect(tab.match(/<KpiCard /g)?.length).toBe(3)
    for (const etiqueta of ['Te deben', 'Vencido', 'Cobrado']) expect(tab).toContain(`label="${etiqueta}"`)
    for (const vieja of ['Deuda al inicio', 'Notas a crédito', 'Pagos aplicados', 'Cobrado en dinero', 'Saldo a favor actual']) expect(tab).not.toContain(`label="${vieja}"`)
    expect(tab).not.toContain('notas en alerta')
  })

  it('P5 · la antigüedad es una sola barra (sin el bloque de 4 barras)', () => {
    expect(vista).not.toContain('function AgingBars')
    expect(tab).toContain('aria-label="Antigüedad de la deuda"')
  })

  it('P6 · el cuadre contable está plegado y se abre solo si algo no cuadra', () => {
    expect(tab).toContain('<details open={cuadreConProblema}')
    expect(tab).toContain('cxcData?.revisionesSaldoActual?.length > 0')
    expect(tab).toContain('kpis.totalAbonosSinClasificar > 0')
  })

  it('P11 · saldo a favor y pagos de más solo como línea, si hay montos', () => {
    expect(tab).toContain('(r.saldoAFavor > 0 || r.pagadoDeMas > 0)')
  })
})

describe('H3 · reglas por fase (se activan al implementar cada fase)', () => {
  it.todo('Fase 3 · P2/P4 · sin sub-pestañas Alertas ni Movimientos')
  it.todo('Fase 3 · P9 · Proveedores no aparece en esta pestaña')
})
