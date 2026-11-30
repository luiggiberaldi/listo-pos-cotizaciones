// src/utils/__tests__/abonoModalContratoOp123.test.js
// OP-2026-123: Arnés de contrato sobre FichaClienteModal.jsx para vigilar que:
//   1. Exista el botón "+ Agregar otra forma de pago" en abonos y saldos a favor.
//   2. El botón Confirmar permanezca bloqueado cuando hay sobrante sin decisión explícita.
//   3. Existan las opciones de Saldo a Favor, Vuelto entregado, Ajustar a deuda,
//      el comprobante para WhatsApp y la anulación en pareja.
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const modal = fs.readFileSync(path.resolve(raiz, 'src/components/clientes/FichaClienteModal.jsx'), 'utf8')
const migStaging = fs.readFileSync(path.resolve(raiz, 'supabase/staging/338_staging_abono_sobrante_y_pareja.sql'), 'utf8')
const migProd = fs.readFileSync(path.resolve(raiz, 'supabase/migrations/329_abono_sobrante_y_pareja.sql'), 'utf8')

describe('OP-2026-123 · Contrato de FichaClienteModal y paridad de migraciones', () => {
  it('expone pagos combinados, opciones de sobrante y anulación en pareja (sin tarjeta de WhatsApp por decisión del dueño)', () => {
    expect(modal).toContain('data-testid="abono-agregar-linea"')
    expect(modal).toContain('data-testid="saldo-favor-agregar-linea"')
    expect(modal).toContain('data-testid="abono-excedente-panel"')
    expect(modal).toContain('data-testid="abono-destino-saldo-favor"')
    expect(modal).toContain('data-testid="abono-destino-vuelto"')
    expect(modal).toContain('data-testid="abono-ajustar-deuda"')
    expect(modal).not.toContain('data-testid="recibo-whatsapp-card"')
    expect(modal).toContain('data-testid="anular-pareja-checkbox"')
    expect(modal).toContain('faltaDecisionExcedente')
  })

  it('mantiene la misma firma de 13 argumentos en cxc_registrar_abono_atomico (evita error 42725)', () => {
    expect(migStaging).toContain('REVOKE ALL ON FUNCTION public.cxc_registrar_abono_atomico(uuid, numeric, text, text, text, uuid, uuid, text, text, text, boolean, text, jsonb)')
    expect(migProd).toContain('REVOKE ALL ON FUNCTION public.cxc_registrar_abono_atomico(uuid, numeric, text, text, text, uuid, uuid, text, text, text, boolean, text, jsonb)')
    expect(migStaging).toContain('cxc_anular_pago_dividido')
    expect(migProd).toContain('cxc_anular_pago_dividido')
  })
})
