# OP-2026-129 — Herramientas destructivas solo para desarrollador (N41) y cierre verificado de PDF de Crédito (N24)

**Fecha:** 2026-12-01 · **Estado:** Publicado en producción · **Solicitud / commit:** [#136](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/136)

## En resumen

- **Qué se hizo:** se cerraron las **5 herramientas destructivas** del servidor (*Restaurar respaldo*, *Reinicio operacional*, *Borrado total*, *Seed Demo* y *Stress Seed*) para que **solo el rol `desarrollador`** pueda ejecutarlas, y se ocultó el botón **"Importar backup"** en la pantalla de Configuración para cualquier otro rol (falla `N41`). Además se auditó la falla **`N24`** (PDF de Reportes → Crédito) y se confirmó con pruebas en verde que **ya estaba corregida en producción desde `OP-2026-106`**, actualizando su registro.
- **Qué significa para el negocio:** ni el jefe ni administración (ni ningún otro rol) pueden borrar por accidente las ventas, despachos, cotizaciones o sobrescribir la base de datos con un respaldo antiguo. El jefe conserva el botón de **Descargar backup** (solo lectura, sin riesgo).
- **Estado y siguiente paso:** probado y listo para publicar en producción (sin cambios en la base de datos).

---

## 1. Qué cambió para el negocio

- **Restaurar respaldo ("Importar backup"):** antes el botón se mostraba también al jefe y el servidor aceptaba a jefe y administración. Ahora el botón y el servidor lo permiten **únicamente al desarrollador**. Descargar una copia de seguridad sigue disponible para jefe y desarrollador.
- **Reinicio operacional y herramientas del Tester (*Borrado total*, *Seed Demo*, *Stress Seed*):** antes el servidor aceptaba a jefe y administración aunque la pantalla los ocultara. Ahora el servidor los rechaza de inmediato (`403`) si quien llama no es `desarrollador`.
- **PDF de Reportes → Crédito (`N24`):** al auditar el código actual de producción se confirmó que:
  1. Los días de vencimiento ya se calculan contra la **fecha de corte del período elegido** (`rango.to`) en hora Venezuela, y no contra hoy.
  2. El PDF ya incluye el cuadro **"RESUMEN DEL PERÍODO"** con saldo inicial, cargos, abonos, CxC al cierre y desglose de cobros en dinero vs. cruces/saldo a favor.
  3. Solo faltaba actualizar su fila en `REGISTRO-FALLAS-CODIGO.md` a **🟢 producción (`OP-2026-106`)**.

---

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Pruebas:** `7/7` pruebas nuevas en `api/handlers/__tests__/n41DestructiveDevOnly.test.js` (verifica que `jefe`, `administracion`, `supervisor`, `vendedor` y `logistica` reciben `403` sin tocar la base de datos en los 5 endpoints y que la pantalla oculta "Importar backup"), `5/5` en `op101Fase3Financieros.test.js` (confirma `N24`), `documentacionOp127.test.js` en verde, auditoría de cobertura (`auditFase0Op109`, `auditoriaCoberturaOp110`) y `vite build` + PWA en verde.
- **Respaldo previo:** No aplica (no se modificó la base de datos).
- **Probadores automáticos:**
  - Verificador diario de ventas reales en staging (12:00 a. m. L–S): **sin impacto**.
  - Probador nocturno completo en staging (1:00 a. m.) y monitor de Kardex: **sin impacto** (corre con credenciales de desarrollador).
  - Auditor de saldos y comisiones en producción (2:00 a. m.): **sin impacto**.
  - Avisos programados del servidor (`wrangler.toml`): **sin impacto**.
  - Pruebas automáticas de código (`vitest`): se agregó la suite `n41DestructiveDevOnly.test.js`.

---

## 3. Detalle técnico (referencia para la IA)

- `api/handlers/admin.js`: reemplazado `verifyAuth` + `verifyAdminRole` por `validateOperator` + `operador.rol !== 'desarrollador'` en `handleRestore`, `handleResetOperacional`, `handleTesterClearAll`, `handleTesterSeedDemo` y `handleTesterStressSeed`.
- `src/views/ConfiguracionView.jsx`: botón `Importar backup`, input `restoreInputRef` y bloque `confirmRestore` condicionados a `esDesarrollador`.
- `api/handlers/__tests__/n41DestructiveDevOnly.test.js`: pruebas unitarias de los 5 handlers y contrato de pantalla.
- `docs/operaciones/REGISTRO-FALLAS-CODIGO.md` y `docs/operaciones/REGISTRO.md`: cierre de `N41` (`OP-2026-129`) y sincronización de `N24` (`OP-2026-106`).
