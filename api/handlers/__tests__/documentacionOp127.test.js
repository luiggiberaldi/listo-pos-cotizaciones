// api/handlers/__tests__/documentacionOp127.test.js
// Guardián automático de documentación (OP-2026-127 — Fase 5):
// Verifica en <1s que el índice maestro (REGISTRO.md) no tenga enlaces rotos ni
// números OP repetidos, que existan la Memoria Viva y la plantilla, y que todo
// documento OP-2026-*.md en docs/operaciones/ esté registrado.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(process.cwd())
const OPS_DIR = path.join(ROOT, 'docs', 'operaciones')
const REGISTRO_PATH = path.join(OPS_DIR, 'REGISTRO.md')
const ESTADO_ACTUAL_PATH = path.join(ROOT, 'docs', 'ESTADO-ACTUAL.md')
const PLANTILLA_PATH = path.join(OPS_DIR, '_PLANTILLA-CASO.md')

describe('Guardián de documentación (OP-2026-127)', () => {
  it('existen los archivos clave de documentación (REGISTRO, ESTADO-ACTUAL y plantilla)', () => {
    expect(fs.existsSync(REGISTRO_PATH)).toBe(true)
    expect(fs.existsSync(ESTADO_ACTUAL_PATH)).toBe(true)
    expect(fs.existsSync(PLANTILLA_PATH)).toBe(true)
  })

  it('REGISTRO.md no tiene enlaces locales rotos', () => {
    const content = fs.readFileSync(REGISTRO_PATH, 'utf8')
    const linkRegex = /\]\(([^)#]+)\)/g
    const rotos = []
    let match
    while ((match = linkRegex.exec(content)) !== null) {
      const href = match[1].trim()
      if (/^https?:\/\//i.test(href)) continue
      const target = path.resolve(OPS_DIR, href)
      if (!fs.existsSync(target)) {
        rotos.push(href)
      }
    }
    expect(rotos, `Enlaces rotos en REGISTRO.md: ${rotos.join(', ')}`).toEqual([])
  })

  it('REGISTRO.md no tiene números OP-AAAA-NNN repetidos', () => {
    const content = fs.readFileSync(REGISTRO_PATH, 'utf8')
    const rowRegex = /^\|\s*(OP-\d{4}-\d{3})\s*\|/gm
    const vistos = new Set()
    const repetidos = []
    let match
    while ((match = rowRegex.exec(content)) !== null) {
      const id = match[1]
      if (vistos.has(id)) repetidos.push(id)
      vistos.add(id)
    }
    expect(repetidos, `Números OP repetidos: ${repetidos.join(', ')}`).toEqual([])
    expect(vistos.size).toBeGreaterThanOrEqual(127)
  })

  it('todo archivo OP-2026-*.md en docs/operaciones/ está referenciado en REGISTRO.md', () => {
    const registro = fs.readFileSync(REGISTRO_PATH, 'utf8')
    const archivosOp = fs
      .readdirSync(OPS_DIR)
      .filter((name) => /^OP-\d{4}-\d{3}_.+\.md$/.test(name))

    const sinRegistrar = archivosOp.filter((name) => !registro.includes(name))
    expect(sinRegistrar, `Archivos OP sin registrar: ${sinRegistrar.join(', ')}`).toEqual([])
  })

  it('los documentos nuevos (desde OP-2026-127) incluyen sección "## En resumen"', () => {
    const dirs = [OPS_DIR, path.join(ROOT, 'docs', 'plans')]
    const sinResumen = []
    for (const dir of dirs) {
      if (!fs.existsSync(dir)) continue
      const files = fs.readdirSync(dir).filter((name) => /^OP-2026-(\d{3})_.+\.md$/.test(name))
      for (const name of files) {
        const num = Number(name.match(/^OP-2026-(\d{3})_/)[1])
        if (num < 127) continue
        const body = fs.readFileSync(path.join(dir, name), 'utf8')
        if (!/^##\s+En resumen\b/m.test(body)) {
          sinResumen.push(name)
        }
      }
    }
    expect(sinResumen, `Documentos nuevos sin "## En resumen": ${sinResumen.join(', ')}`).toEqual([])
  })
})