# OP-2026-150 — Limpieza de comisiones heredadas en EMPRESA y candado al reasignar clientes

**Fecha:** 2026-12-23 · **Estado:** ✅ **Publicado y verificado en producción el 2026-12-23** (0 migraciones) · **Rama:** `fix/op-150-no-mover-comisiones-a-empresa` · **Solicitud / commit:** [#157](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/157)

## En resumen

- **Qué se hizo:** se respaldaron y eliminaron las **73 comisiones** (\$275,39) y **14 liberaciones** que habían caído en el usuario **EMPRESA** al reasignar clientes a mano con la opción de mover comisiones activada (incluida la de \$2,76 del `#5467` heredada de Josué Marciales). Además, se agregó un **candado permanente** en el servidor y en ambas pantallas de reasignación para que nunca se muevan comisiones hacia un usuario sin comisión (`vendedor_sin_comision`).
- **Qué significa para el negocio:** **EMPRESA** queda en **\$0,00** de comisiones en todos los reportes y nunca más volverá a aparecer en *Reportes → Comisiones* aunque alguien reasigne un cliente a mano hacia **EMPRESA**.
- **Estado y siguiente paso:** limpieza ejecutada y verificada en producción (`0` comisiones restantes en EMPRESA); candado probado con `vitest` y `vite build` y publicado en producción el 2026-12-23 (0 cambios de esquema en BD).

---

## 1. Qué cambió para el negocio

- **Causa detectada:** EMPRESA nunca generó comisiones propias, pero al reasignar manualmente clientes de vendedores retirados hacia EMPRESA dejando encendida la opción *"Sí, pasarlas"*, el sistema le heredaba comisiones viejas del vendedor anterior (por ejemplo, `#5467` por \$2,76 de *Josué Riera*, heredado de *Josué Marciales* el 23/12 a las 11:37 a. m.).
- **Limpieza en producción (con respaldo previo):** se eliminaron las **73 comisiones** (\$275,39) y **14 liberaciones** asociadas a `EMPRESA`, dejándola en **\$0,00**.
- **Candado permanente (pantalla + servidor):**
  - En **Reasignar cliente** (`ReasignacionModal.jsx`) y **Reasignar clientes en bloque** (`UsuariosView.jsx`), al elegir a **EMPRESA** (`vendedor_sin_comision`) ya no aparece la pregunta *"¿Pasar comisiones?"*; se muestra un aviso claro de que las comisiones se quedan con el vendedor anterior.
  - En el **servidor** (`api/handlers/clientes.js`), aunque un navegador viejo o una petición directa envíe `moverComisiones: true`, si el destino tiene rol `vendedor_sin_comision` (no externo), el servidor fuerza siempre `p_mover_comisiones = false`.

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Respaldo previo:** guardado antes de eliminar en `construacero-backups/pre-limpieza-comisiones-empresa-2026-12-23.json` (73 comisiones por \$275,39 + 14 liberaciones).
- **Verificación en producción:** `EMPRESA` (`bddc4dc1-6692-4420-8959-4639f52f024f`) quedó con **0 comisiones** y **0 liberaciones**.
- **Pruebas:** `noMoverComisionesEmpresaOp150.test.js` (`2/2`), `auditFase0Op109.test.js` (`4/4`), `auditoriaCoberturaOp110.test.js` (`4/4`) y compilación de producción (`vite build` + PWA, 84 archivos precacheados) en verde.
- **Probadores automáticos (`OP-2026-105`):**
  - **Auditor de saldos y comisiones en producción (2:00 a. m.):** sin impacto negativo.
  - **Verificador diario (12:00 a. m.) y Probador nocturno (1:00 a. m.):** sin impacto negativo.
  - **Pruebas automáticas (`vitest`):** ampliadas con `api/handlers/__tests__/noMoverComisionesEmpresaOp150.test.js`.

---

## 3. Detalle técnico (referencia para la IA)

- `api/handlers/clientes.js`: helper `esDestinoSinComision` y guarda en `reasignarClienteAtomico` y `reasignarBulkAtomico` forzando `moverComisiones = false` cuando `rol === 'vendedor_sin_comision' && !es_externo`.
- `src/components/clientes/ReasignacionModal.jsx` y `src/views/UsuariosView.jsx`: detectan `destinoSinComision`, reemplazan los botones Sí/No por aviso informativo y envían `moverComisiones: false`.
- `api/handlers/__tests__/noMoverComisionesEmpresaOp150.test.js`: valida contrato en servidor y pantallas.
