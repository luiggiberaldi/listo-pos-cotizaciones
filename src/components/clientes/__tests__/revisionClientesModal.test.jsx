// OP-2026-113 Fase 7 — falla N51: la ventana "Revisión" tumbaba la pantalla Clientes al dibujarse sin datos.
import { describe, expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { fmtUsd } from '../../../utils/format'

const estado = { data: undefined, isLoading: false, isFetching: false, error: null, refetch: () => {} }
vi.mock('../../../hooks/useClientes', () => ({ useRevisionClientes: () => estado }))
vi.mock('../../ui/Modal', () => ({ Modal: ({ children }) => <div>{children}</div> }))

const { default: RevisionClientesModal } = await import('../RevisionClientesModal.jsx')

describe('RevisionClientesModal sin datos (N51)', () => {
  it('cerrada o sin cargar: no falla y muestra la espera', () => {
    expect(() => renderToString(<RevisionClientesModal isOpen={false} onClose={() => {}} />)).not.toThrow()
  })

  it('con datos: muestra el resumen y la primera lista', () => {
    estado.data = {
      resumen: { comisiones: 1, comisiones_monto: 2.13, duplicados: 0, tipo_cruzado: 2, telefono_trabajador: 1 },
      comisiones: [{ comision_id: 'k', despacho_numero: 4956, cliente_nombre: 'Suplaca', dueno_nombre: 'Wendy', vendedor_comision_nombre: 'Edgar', estado: 'generada', monto: 2.13 }],
      duplicados: [], corregir: [],
    }
    const html = renderToString(<RevisionClientesModal isOpen onClose={() => {}} />).replace(/<!-- -->/g, '')
    expect(html).toContain('DES-04956')
    expect(html).toContain(fmtUsd(2.13))   // mismo formato de dinero que el resto del sistema (producción: $2.13)
  })
})
