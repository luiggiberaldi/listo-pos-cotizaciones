# OP-2026-132 — Reporte "Ventas del día" y verificador diario reconocen intercambios

**Fecha:** 2026-12-04 · **Estado:** Publicado en producción (2026-12-04) · **Solicitud / commit:** [#139](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/139)

## En resumen

- **Qué se hizo:** enseñamos al reporte **"Ventas del día"** (pantalla y PDF) y al **Verificador diario nocturno** a cruzar las diferencias de pago contra los ajustes por intercambio o devolución registrados en Cuentas por Cobrar.
- **Qué significa para el negocio:** cuando un cliente cambie mercancía por una más cara o más barata (como ocurrió en la nota **DES-05091** de Mauricio Andrade el martes 1 de diciembre), el sistema ya no levantará una falsa alarma de "pagos no cuadran" ni contará el dinero dos veces en caja; en su lugar mostrará una nota informativa clara explicando la diferencia. Si de verdad falta dinero por otra razón, la alerta sigue encendiéndose normalmente.
- **Estado y siguiente paso:** publicado en producción el 2026-12-04 mediante la solicitud **#139**; el verificador diario lo aplicará automáticamente a partir de su próxima corrida.

---

## 1. Qué cambió para el negocio

- **Origen del caso (DES-05091):** el martes 1 de diciembre, Mauricio Andrade cambió 3 láminas más económicas (\$73,41) por 3 más gruesas (\$100,95) y pagó la diferencia de \$27,54 en USDT al momento. El dinero, el inventario, el saldo del cliente (\$0,00) y la comisión del vendedor (\$2,02) quedaron perfectos, pero el verificador marcó aviso porque la forma de pago original de la nota conservaba \$73,41 mientras los \$27,54 se registraron en Cuentas por Cobrar.
- **Cómo se muestra ahora:**
  - Si la diferencia coincide al centavo con un **intercambio** registrado en Cuentas por Cobrar, la fila muestra en texto informativo (azul en pantalla, gris normal en PDF): *"Intercambio (+\$27,54 cobrado en CxC: USDT)"* o *"Intercambio (+\$27,54 quedó por cobrar en CxC)"*, sin marcar la fila en amarillo.
  - Si la diferencia coincide al centavo con una **devolución parcial** registrada en Cuentas por Cobrar, muestra *"Devolución (-\$XX,XX ajustado en CxC)"*, sin falsa alarma.
  - **Cero doble conteo:** los totales cobrados de la hoja "Ventas del día" no se inflan porque la diferencia sigue viviendo únicamente en Abonos de Cuentas por Cobrar.
  - **Cero cambios en base de datos:** no se tocó ninguna tabla, migración ni regla de pagos o comisiones.

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Pruebas:** pruebas unitarias de `ventasDia.test.js` (4 nuevos escenarios: DES-05091 cobrado en CxC, intercambio a crédito, devolución parcial y descuadre real), `ventasDiaPDF.test.js` (PDF con nota informativa), `documentacionOp127.test.js` y compilación completa (`npm run build`).
- **Respaldo previo:** no aplica (0 cambios en base de datos).
- **Probadores automáticos:**
  - **Verificador diario de ventas reales en staging (`verificador-diario-staging.yml`):** actualizado para pasar los movimientos de Cuentas por Cobrar a `construirVentasDia`, evitando falsos avisos en días con intercambios o devoluciones.
  - **Pruebas automáticas de código y PDFs (`vitest`):** ampliadas con 5 casos nuevos en `ventasDia.test.js` y `ventasDiaPDF.test.js`.
  - **Probador nocturno completo en staging (`staging-e2e-nightly.yml`) y Auditor de saldos en producción (`auditor-saldos-main.yml`):** sin impacto.

---

## 3. Detalle técnico (referencia para la IA)

- `src/utils/ventasDia.js`: `construirVentasDia` acepta parámetro opcional `movimientosCxc = []`, valida diferencias explicadas por cargos/abonos/créditos de intercambio o devolución por `despacho_id` y devuelve `notasInformativas` por fila sin alterar `montos`, `totales`, `cobradoUsd` ni `porCobrarUsd`.
- `api/handlers/ventasDia.js`: incluye `tiene_devoluciones` en la consulta de `notas_despacho` y, solo si hay notas con devoluciones/intercambios ese día, consulta sus movimientos en `cuentas_por_cobrar` en paralelo con `clientes`.
- `src/components/reportes/TabVentasDia.jsx` y `src/services/pdf/ventasDiaPDF.js`: muestran `notasInformativas` en la columna `Ref. / avisos` como texto informativo (no como alerta).
- `scripts/verificador-diario-staging.mjs`: pasa los movimientos CxC deduplicados (`prod.histCxc` + `prod.movsCxc`) a `construirVentasDia`.
