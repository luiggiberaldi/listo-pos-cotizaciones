# OP-2026-149 — Botón "Corte" en curso (sábado a jueves) y período activo visible

**Fecha:** 2026-12-23 · **Estado:** ✅ **Publicado en producción el 2026-12-23** (0 migraciones) · **Rama:** `feat/op-149-corte-en-curso-y-rango-visible` · **Solicitud / commit:** [#156](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/156)

## En resumen

- **Qué se hizo:** se ajustó el botón **"Corte"** (viernes a jueves) para que de **sábado a jueves** muestre el **corte en curso** (desde el último viernes hasta hoy), mientras que los **viernes** (día de pago) sigue mostrando el corte recién cerrado (viernes anterior → jueves ayer). Además, el selector de fechas ahora muestra siempre una línea clara con las **fechas activas** y avisa en ámbar si el usuario editó **Rango** sin pulsar **Aceptar**.
- **Qué significa para el negocio:** al abrir *Reportes → Comisiones*, *Comisiones* o *Mis Ventas* en cualquier día de la semana, ves de inmediato el corte actual sin confundirlo con el de la semana pasada (ni ver trabajadores retirados de la semana anterior), y nunca vuelves a descargar un PDF de otro período por olvidar pulsar *Aceptar*.
- **Estado y siguiente paso:** probado con pruebas automáticas y compilación de producción; publicado en producción el 2026-12-23 (0 cambios en base de datos).

---

## 1. Qué cambió para el negocio

- **Regla clara del botón "Corte" (`getCorteSemanalRange`):**
  - **Sábado a jueves:** muestra desde el **viernes más reciente hasta hoy** (ej. miércoles `23/12` → `18/12/2026 → 23/12/2026`; jueves `24/12` → `18/12/2026 → 24/12/2026`).
  - **Viernes (día de liquidación):** mantiene el **corte recién cerrado** (`viernes pasado → jueves ayer`, ej. viernes `25/12` → `18/12/2026 → 24/12/2026`) para liquidar con un clic.
- **Fechas siempre visibles en el selector (`DateRangeSelector`):**
  - Debajo de los botones aparece **`Período activo: DD/MM/AAAA → DD/MM/AAAA`** (o una sola fecha si es un solo día).
  - Si el usuario cambia `Desde` o `Hasta` en **Rango** y todavía no ha pulsado **Aceptar**, aparece el aviso **`Sin aplicar · pulsa Aceptar`** y el botón cambia a **`Aplicar rango`** en color ámbar.

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Pruebas:** `corteSemanalOp149.test.js` (`7/7` en verde) y compilación de producción (`vite build` + PWA, 84 archivos precacheados) sin errores.
- **Respaldo previo:** No aplica (0 cambios en base de datos, 0 migraciones).
- **Probadores automáticos (`OP-2026-105`):**
  - **Verificador diario (12:00 a. m.), Probador nocturno (1:00 a. m.) y Auditor de saldos (2:00 a. m.):** sin impacto negativo.
  - **Pruebas automáticas (`vitest`):** ampliadas con `src/utils/__tests__/corteSemanalOp149.test.js` cubriendo los 7 días de la semana.

---

## 3. Detalle técnico (referencia para la IA)

- `src/utils/dateHelpers.js`: `getCorteSemanalRange(offset = 0, referencia = new Date())` usa `day === 5` para el corte recién cerrado y `(day - 5 + 7) % 7` para el corte en curso (sábado a jueves).
- `src/components/reportes/DateRangeSelector.jsx`: muestra `Período activo` en formato `DD/MM/YYYY` y detecta `hayCambiosSinAplicar` en el rango personalizado.
- `src/utils/__tests__/corteSemanalOp149.test.js`: valida los 7 días de la semana, `offset = -1` y el contrato visual de `DateRangeSelector.jsx`.
