# OP-2026-120 — Quitar el "Cuadre contable" y "Pagos de más sin deuda" de Por cobrar

**Fecha:** 2026-11-30 · **Estado:** **publicado en producción el 2026-11-30** — solicitud [#123](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/123), unión `e20b7983`; servidor (Cloudflare) y sitio (Vercel) desplegados en verde. Se hizo como OP-2026-118 y se renumeró a 120 porque ese número lo tomó otro caso.

## En resumen

- El dueño pidió quitar dos recuadros de **Reportes → Por cobrar**:
  1. **"Cuadre contable"** (deuda al inicio + notas − pagos = deuda al final), en **Resumen**.
  2. **"Pagos de más sin deuda"** (recuadro amarillo), en **Clientes**, y la línea "Pagos de más sin deuda: $X" del Resumen.
- Para no perder la alarma del cuadre: si algún día **algo no cuadra** aparece **un aviso en rojo** con el detalle. Cuando todo está bien, no se ve nada.
- La **ficha de cada cliente** sigue avisando "Pagado de más: $X" cuando corresponde: solo se quitó del reporte.
- No cambia ningún número guardado, ni el PDF, ni la base de datos: es solo la pantalla.

## ¿Cuántos clientes tienen "pagos de más"? (consulta de solo lectura en producción, 2026-11-30)

| Fuente | Clientes | Monto |
|---|---|---|
| Lo que mostraba la pantalla del reporte | 1 (Ferretería El Gran Adonay) | $7,76 |
| Historial completo de la base de datos (`v_cxc_pagado_de_mas`) | **16** | **$4.969,71** |

**Actualización:** el mismo día se limpiaron en [OP-2026-119](OP-2026-119_auditoria-pagos-de-mas.md): quedan **3 clientes / $2.007** esperando respuesta, y el Auditor de saldos de las 2:00 a. m. avisa si aparece uno nuevo. Por eso quitar el recuadro del reporte no deja el problema sin vigilancia.

Los 16 son los mismos que se encontraron en OP-2026-038 y OP-2026-042; **nunca se corrigieron** (quedaron esperando las decisiones de OP-2026-041). Los más grandes: Decoraciones Encendo Alfa & Omega $1.949, Adalberto Rojas $1.051, Ferrechuros 2025 $810, A_40 C.A. $600, Carlos Escalona $356; los otros 11 suman $203,71.

**Pendiente:** el reporte cuenta solo 1 porque calcula con otro método que la vista de la base de datos. No se investigó la diferencia en este caso.

## Qué se cambió

| Archivo | Cambio |
|---|---|
| `src/views/ReportesView.jsx` | Sin recuadro "Cuadre contable" (queda aviso rojo solo si algo no cuadra). Sin recuadro "Pagos de más sin deuda" en Clientes ni su línea en Resumen; el "Saldo a favor de clientes" se mantiene. |
| `scripts/test-cxc-reporte-ui.mjs` | El probador en navegador ya no busca el cuadre; ahora comprueba que **no** aparezca. |
| `README.md` | Se actualizó la descripción del resumen de Por cobrar. |

También desaparecen dos notas que vivían dentro del cuadre: "Incluye $X de pagos por devolución o ajuste…" y "El saldo a favor es el de hoy…".

## Probadores automáticos (regla OP-2026-105)

- **Verificador diario, Probador nocturno y Auditor de saldos:** no se ven afectados; ninguno revisa estos recuadros en pantalla. El Auditor de saldos (2:00 a. m.) sigue revisando en producción que los saldos cuadren.
- **Pruebas automáticas (`vitest`):** 3 revisaban estos recuadros y se ajustaron para exigir que ya no estén (ver Verificación). Los datos de "pagos de más" se siguen calculando igual.
- **Probador manual en navegador** (`scripts/test-cxc-reporte-ui.mjs`): ajustado.

## Verificación

- **Pruebas automáticas:** 1.411 pruebas; se ajustaron 3 que revisaban los recuadros quitados (`cxcPantallaContrato114`, `mobileResponsiveContract077`) y pasan. La única que falla en la carpeta de trabajo (`medirRendimientoServerTiming`) pide el archivo de conexión `.env`; no tiene que ver con este cambio.
- **Armado del sitio:** correcto.
- **Revisión en pantalla (staging, usuario Jefe E2E, 2026-11-30):** Por cobrar → Resumen muestra solo Te deben / Vencido / Cobrado y la barra de antigüedad, sin "Cuadre contable"; Clientes muestra la lista sin el recuadro "Pagos de más sin deuda". Sin errores nuevos en la consola (solo fallan las tasas de cambio del servidor local de pruebas, ajeno al cambio).
- **Publicado** el 2026-11-30: [#123](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/123), unión `e20b7983`. Antes de publicar: 1.417 pruebas en verde y armado correcto. No se revisó en pantalla en producción (sí en staging).
