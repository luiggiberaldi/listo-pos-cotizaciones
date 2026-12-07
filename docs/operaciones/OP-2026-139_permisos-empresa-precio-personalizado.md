# OP-2026-139 — Llavero de permisos en `EMPRESA` y precios personalizados

**Fecha:** 2026-12-07 · **Rama:** `feat/op-139-permisos-empresa-precio-personalizado` · **Plan:** [plan](../plans/OP-2026-139_plan-permisos-empresa-precio-personalizado.md)
**Estado:** ✅ **Probado en staging (`spupqgkdsgohxxfoxydl`) el 2026-12-07** (migración `332` aplicada + 8/8 comprobaciones en vivo + 72/72 pruebas automáticas + compilación limpia). **Producción:** sin tocar (pendiente tu "sí" para aplicar migración `332` y fusionar el PR).

## En resumen

- Se creó un **llavero flexible de permisos** (`usuarios.permisos` en formato JSONB) editable desde **Usuarios**, encendido inicialmente en el usuario **`EMPRESA`** (`vendedor_sin_comision`, cero comisiones) con la llave `editar_precios_cotizacion`.
- Permite usar **"Otro precio"** (precio personalizado en `$`) en **Cotizaciones**, **Pasar Cotización → Despacho** y **Venta rápida**, con **aviso amarillo si queda bajo costo** (verificado en el servidor sin exponer `costo_usd`) y **confirmación obligatoria** listando los artículos con precio personalizado antes de crear el despacho.

## Cambios realizados

1. **Base de datos (`332_op139_permisos_usuario_y_precio_personalizado.sql` + vuelta atrás):**
   - Columna `usuarios.permisos` (`JSONB`, por defecto `'{}'`) y encendido automático de `editar_precios_cotizacion: true` en `EMPRESA`.
   - Columnas `precio_personalizado` (`BOOLEAN`) y `precio_lista_usd` (`NUMERIC(12,4)`) en `cotizacion_items` y `notas_despacho_items`.
2. **Servidor (`operatorSession.js`, `auth-operators.js`, `admin.js`, `cotizaciones.js`, `despachos.js`, `worker.js`):**
   - `permisos` viaja en la sesión del operador y se edita con lista blanca en `/api/admin/users`.
   - Nuevo endpoint `POST /api/cotizaciones/revisar-precios`: detecta precios personalizados por debajo de `costo_usd` sin devolver nunca el costo al navegador.
   - Candado `403` si un operador sin permiso intenta guardar `precio_personalizado = true` en Cotizaciones o Venta rápida; propagación exacta de `precio_unit_usd`, `precio_personalizado` y `precio_lista_usd` a `notas_despacho_items`.
3. **Pantallas (`UsuariosView.jsx`, `useUsuarios.js`, `CotizacionCesta.jsx`, `CotizacionBuilder.jsx`, `CotizacionesView.jsx`, `VentaRapidaView.jsx`, `DespachoCard.jsx`, `useCotizaciones.js`, `useDespachos.js`):**
   - Casilla **"Puede editar precios en cotizaciones y venta rápida"** en crear/editar usuario.
   - Botón **`Otro` / `Otro precio`** en la cesta de Cotizaciones y Venta rápida + etiqueta `Personalizado` + aviso amarillo bajo costo.
   - Recuadro amarillo con lista de productos y casilla de confirmación obligatoria al pasar a Despacho o confirmar Venta rápida.
   - Etiqueta **`Precio personalizado`** en la tarjeta del despacho.

## Verificación realizada

- **Pruebas automáticas (`vitest`):** 72/72 en verde (`precioPersonalizadoOp139.test.js`, `auditoriaCoberturaOp110.test.js`, `operatorSessions.test.js`) + `npm run build` sin errores.
- **Staging en vivo (`spupqgkdsgohxxfoxydl`):** migración `332` aplicada y 8/8 comprobaciones en vivo pasadas (EMPRESA con permiso encendido, guardado en `cotizacion_items`, propagación exacta a `notas_despacho_items`, limpieza total con 0 residuos).

## Impacto en probadores y vigilantes automáticos (regla OP-2026-105)

| Probador / Vigilante | ¿Afectado? | Detalle |
|---|---|---|
| **Verificador diario en staging (12:00 a. m.)** | No | Usa los precios ya guardados en la cotización/despacho. |
| **Probador nocturno completo en staging (1:00 a. m.)** | No | Columnas nuevas llevan valores por defecto (`false` / `NULL` / `'{}'`). |
| **Auditor de saldos y comisiones en producción (2:00 a. m.)** | No | `EMPRESA` mantiene rol `vendedor_sin_comision` (cero comisiones). |
| **Pruebas automáticas (`vitest`)** | Sí, ampliadas | Se agregó `precioPersonalizadoOp139.test.js`. |
| **Avisos programados (`wrangler.toml`)** | No | Sin cambios en tareas programadas. |
