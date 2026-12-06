// OP-2026-136: contrato de seguridad y verificación del respaldo diario cifrado en la nube.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const workflowPath = path.resolve(process.cwd(), '.github/workflows/respaldo-diario-main.yml')
const yml = fs.readFileSync(workflowPath, 'utf8')

describe('OP-2026-136 — respaldo diario cifrado (contrato de seguridad)', () => {
  it('corre diario a las 3:00 a. m. VE (07:00 UTC) con permisos mínimos solo lectura', () => {
    expect(yml).toContain('cron: "0 7 * * *"')
    expect(yml).toContain('contents: read')
  })

  it('cifra con AES-256 + PBKDF2, prueba el descifrado y borra los archivos sin cifrar antes de subir', () => {
    expect(yml).toContain('openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt')
    expect(yml).toContain('openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000')
    expect(yml).toContain('rm -f "$RAW_DUMP" "$TEST_DEC"')
    const idxRm = yml.indexOf('rm -f "$RAW_DUMP" "$TEST_DEC"')
    const idxUpload = yml.indexOf('actions/upload-artifact@v4')
    expect(idxRm).toBeGreaterThan(-1)
    expect(idxUpload).toBeGreaterThan(idxRm)
  })

  it('verifica las tablas críticas del negocio y limita la retención a 14 días', () => {
    for (const tabla of ['clientes', 'notas_despacho', 'cuentas_por_cobrar', 'productos', 'comisiones']) {
      expect(yml).toContain(tabla)
    }
    expect(yml).toContain('retention-days: 14')
  })

  it('usa el Session Pooler IPv4 de Supabase y no imprime secretos', () => {
    expect(yml).toContain('aws-1-us-west-2.pooler.supabase.com')
    expect(yml).toContain('PGPORT: "5432"')
    expect(yml).not.toContain('echo "$PGPASSWORD"')
    expect(yml).not.toContain('echo "$BACKUP_ENCRYPTION_KEY"')
  })
})
