# OP-2026-152 — Carpeta única para trabajos temporales fuera del Escritorio

**Fecha:** 2026-12-23 · **Estado:** Publicado en `main` el 2026-12-23 (solo reglas de trabajo y documentación; sin cambios en producción) · **Solicitud / commit:** #160

## En resumen

- **Qué se cambió:** se actualizó la regla de carpetas de trabajo en `AGENTS.md` para que todas las carpetas temporales de cada caso se creen dentro de una sola carpeta fuera del Escritorio (`C:\Users\luigg\construacero-trabajos\<caso>`) en lugar de quedar sueltas en el Escritorio (`../construacero-<caso>`).
- **Qué significa para el negocio:** el Escritorio de la PC se mantiene limpio (solo con `construacero` y `construacero-backups`), sin mover la carpeta principal del proyecto ni cambiar cómo se abre el editor.
- **Riesgo y producción:** cero cambios en la aplicación, el servidor ni la base de datos.

---

## 1. Qué cambió

- **Antes (OP-2026-083):** `git worktree add ../construacero-<caso> -b <rama> origin/main` creaba carpetas temporales directamente en `C:\Users\luigg\Desktop\`.
- **Ahora (OP-2026-152):** `git worktree add ../../construacero-trabajos/<caso> -b <rama> origin/main` crea todas las carpetas temporales dentro de `C:\Users\luigg\construacero-trabajos\`, y al publicar cada caso se borran igual que antes.

---

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Pruebas:** verificación de documentación (`documentacionOp127.test.js`) y creación/eliminación real de carpeta temporal dentro de `C:\Users\luigg\construacero-trabajos\`.
- **Respaldo previo:** no aplica (no se modificó base de datos ni código de producción).
- **Probadores automáticos:** **ningún impacto** en el Verificador diario en staging, el Probador nocturno, el Auditor de saldos en producción ni las pruebas de código/PDFs.
