# OP-2026-139 — Llavero de permisos en `EMPRESA` y precios personalizados

**Fecha:** 2026-12-07 · **Rama:** `feat/op-139-permisos-empresa-precio-personalizado` · **Plan:** [plan](../plans/OP-2026-139_plan-permisos-empresa-precio-personalizado.md)
**Estado:** ✅ **Publicado en producción (`oyfyuszgjwcepjpngclv`) el 2026-12-07** — respaldo previo guardado en `construacero-backups/`, migración `332` aplicada y verificada (permiso `editar_precios_cotizacion` activo en `EMPRESA` y `GRANT SELECT (permisos)` verificado), 6/6 flujos aprobados en navegador real de staging, [PR #145](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/145).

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


## Prueba interactiva real en navegador (staging)

Se ejecutó un recorrido completo en navegador real conectado a **staging** (`spupqgkdsgohxxfoxydl`) con cuenta temporal aislada (eliminada al finalizar, 0 datos residuales). La prueba detectó y permitió corregir 5 detalles reales antes de tocar producción:

1. **`useAuthStore.js`:** el perfil en sesión del navegador no conservaba `permisos` al iniciar/restaurar sesión — corregido en las 3 rutas (`switchOperator`, `_restaurarOperador`, `_cargarPerfil`).
2. **`CotizacionesView.jsx` (`ModalDespachar`):** los hooks de confirmación estaban después de `if (!cotizacion) return null` — reubicados arriba del retorno temprano.
3. **Migración `332`:** `public.usuarios` usa permisos de lectura por columna para `authenticated`; se agregó `GRANT SELECT (permisos) ON public.usuarios TO authenticated;` y se aplicó en staging.
4. **`useDespachos.js` y `DespachoCard.jsx`:** la lista de despachos ahora trae `tiene_precio_personalizado` en la misma consulta para mostrar la etiqueta **`Precio personalizado`** a todos los roles sin viajes extra.
5. **`CotizacionBuilder.jsx`:** al reabrir un borrador en modo **Editar**, ahora se conservan `precioPersonalizado` y `precioListaUsd`.

### Resultado final en navegador real (staging): **6 / 6 aprobados**
- Cotizaciones (`Otro`, etiqueta `Personalizado`, aviso amarillo bajo costo sin revelar costo real).
- Borrador → Editar → Enviar → Despachar conservando el precio personalizado.
- Pasar a despacho (aviso amarillo con precio lista vs. personalizado, botón deshabilitado hasta marcar confirmación, traspaso exacto del precio).
- Despachos (etiqueta ámbar **`Precio personalizado`** + total exacto).
- Venta rápida (`Otro precio`, aviso bajo costo y confirmación obligatoria en el paso final).
- Control de seguridad (vendedor normal no ve `Otro`; rol Jefe ve y edita la casilla de permiso en **Usuarios**).
