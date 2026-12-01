# OP-2026-122 — Ajuste del verificador diario ante el candado de dueño de cliente (OP-2026-113)

## En resumen

- **Qué pasaba:** Al revisar las ventas reales del lunes 30 de noviembre de 2026, el **Verificador diario de ventas en pruebas (staging)** marcó un aviso amarillo (`REVISAR DIFERENCIAS`), aunque todas las ventas, cobros, saldos y el PDF del día estaban 100 % cuadrados.
- **Por qué pasaba:** El candado nuevo de seguridad de **OP-2026-113** impide cambiar quién creó un cliente o quién es su dueño original una vez guardado. Cuando el robot intentaba actualizar en pruebas un cliente que ya existía allí, la base de pruebas bloqueaba el cambio con el error `OP113_PROPIEDAD_INMUTABLE`.
- **Qué se cambió:** Se enseñó al verificador diario ([verificador-diario-staging.mjs](../../scripts/verificador-diario-staging.mjs)) a distinguir clientes nuevos de clientes que ya existen en pruebas:
  - Si el cliente es **nuevo** en pruebas, lo copia completo (incluyendo su creador y dueño original).
  - Si el cliente **ya existe** en pruebas, actualiza sus datos (saldos, nombre, teléfono, etc.) **sin tocar** las cuatro columnas protegidas por OP-2026-113 (`creado_por`, `creado_por_nombre`, `dueno_original_id` y `dueno_original_fuente`).
  - Como respaldo adicional, si alguna vez aparece ese aviso en cualquier lote, el robot omite automáticamente esas cuatro columnas y reintenta.
- **Riesgo para producción:** Ninguno. El verificador diario solo lee producción en modo 100 % solo lectura y nunca escribe en el negocio real.

## Impacto en probadores y supervisores automáticos (OP-2026-105)

- **Verificador diario de ventas reales en staging (`verificador-diario-staging.yml`):** **Afectado directamente y corregido.** Con este ajuste vuelve a replicar clientes en staging sin chocar con el candado de OP-2026-113.
- **Probador nocturno completo en staging (`staging-e2e-nightly.yml`):** Sin impacto (usa su propia cuenta E2E aislada).
- **Auditor de saldos y comisiones en producción (`auditor-saldos-main.yml`):** Sin impacto (solo lectura en producción).
- **Pruebas automáticas de código y PDFs (`vitest`):** Sin impacto en reglas de negocio.

## Estado y verificación

- **Estado:** **Publicado y verificado en vivo el 2026-12-01.**
- **Verificación de sintaxis:** `node --check scripts/verificador-diario-staging.mjs` en verde.
- **Prueba en vivo en GitHub Actions:** Ejecución `#46710861651` (38 s) sobre el lunes `2026-11-30` → **✅ TODO CUADRÓ AL CENTAVO** (copia de clientes en staging sin errores y reporte [2026-11-30.md](reportes-diarios/2026-11-30.md) actualizado automáticamente).
- **Solicitud de cambio / commit:** [#129](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/129) · unión `73da6c65`.
