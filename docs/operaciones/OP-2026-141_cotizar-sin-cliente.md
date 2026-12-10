# OP-2026-141 — Cotizar sin cliente (Jefe y vendedores autorizados)

**Fecha:** 2026-12-10 · **Rama:** `feat/op-141-cotizar-sin-cliente` · **Plan:** [plan](../plans/OP-2026-141_plan-cotizar-sin-cliente.md)
**Estado:** ✅ **Publicado en producción (`oyfyuszgjwcepjpngclv`) el 2026-12-10** — respaldo previo guardado en `construacero-backups/`, migración `333` aplicada y verificada (`EMPRESA` con `cotizar_sin_cliente = true` y trigger `validar_cliente_para_cotizar` blindado), 5/5 flujos aprobados en navegador real de staging, [PR #147](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/147).

## En resumen

- Se agregó la llave **`cotizar_sin_cliente`** al llavero de permisos de **Usuarios**, activa **de fábrica** para **Jefe** (y Desarrollador) y **encendida inicialmente en `EMPRESA`** (`vendedor_sin_comision`), editable con una casilla para cualquier otro vendedor.
- Quien tiene esta llave puede activar **"Cotizar sin cliente"** en **Nueva cotización**, escribir un nombre rápido opcional (ej. *"Sr. Carlos / WhatsApp"*) o dejarlo vacío (en la lista y el PDF se muestra **"Cliente general"**), conservando sus permisos normales de precios personalizados y descuentos.
- Al pulsar **"Pasar a despacho"** sobre una cotización sin cliente, el sistema exige **elegir o crear un cliente en ese mismo paso** y lo vincula automáticamente a la cotización y al despacho para no dejar nunca ventas, cobranza ni comisiones huérfanas.

## Cambios realizados

1. **Base de datos (`333_op141_cotizar_sin_cliente.sql` + vuelta atrás):**
   - `public.cotizaciones.cliente_id` ahora acepta `NULL` y se agregó `cliente_nombre_libre TEXT NULL`.
   - Se actualizó el trigger `public.validar_cliente_para_cotizar()` para permitir `cliente_id IS NULL` únicamente si el vendedor es `jefe`/`desarrollador` o tiene `permisos->>'cotizar_sin_cliente' = 'true'` (candado real en base de datos, detectado al probar en staging).
   - Se encendió `cotizar_sin_cliente = true` en el usuario `EMPRESA`.
2. **Servidor (`api/handlers/admin.js`, `api/handlers/cotizaciones.js`, `api/handlers/despachos.js`):**
   - Nueva llave `'cotizar_sin_cliente'` en `PERMISOS_VALIDOS`.
   - Helper `puedeCotizarSinCliente(operador)` + candado `403` si un usuario sin permiso intenta guardar sin cliente; limpieza automática de `cliente_nombre_libre` cuando sí hay cliente; conservación al duplicar o versionar.
   - En `handleCrearDespacho`: si la cotización no tiene cliente, exige `clienteId` válido (`400` si falta), crea el despacho con ese cliente y vincula automáticamente `cotizaciones.cliente_id` (limpiando `cliente_nombre_libre`).
3. **Pantallas y PDF (`UsuariosView.jsx`, `CotizacionBuilder.jsx`, `CotizacionCard.jsx`, `ReciclarCotizacionModal.jsx`, `CotizacionesView.jsx`, `useCotizaciones.js`, `useDespachos.js`, `cotizacionPDF.js`):**
   - Casilla **"Puede cotizar sin cliente"** en crear/editar usuario.
   - Botón **"Cotizar sin cliente"** y campo opcional de referencia en Nueva cotización (se conserva al guardar borrador local y al editar).
   - Etiqueta discreta **`Sin cliente`** en las tarjetas de Cotizaciones y nombre `"Cliente general"` en lista y PDF cuando se deja vacío.
   - Bloque **"Asignar cliente (obligatorio para despachar)"** dentro del modal **Pasar a despacho**, con búsqueda y creación rápida de cliente.

## Verificación realizada

- **Pruebas automáticas (`vitest`):** 14/14 en verde (`cotizarSinClienteOp141.test.js` 6/6, `precioPersonalizadoOp139.test.js` 4/4, `auditoriaCoberturaOp110.test.js` 4/4) + `npm run build` sin errores.
- **Staging en vivo (`spupqgkdsgohxxfoxydl`):** migración `333` aplicada; columnas `cliente_id` (nullable) y `cliente_nombre_libre` verificadas; inserción de cotización sin cliente con `EMPRESA`, vinculación automática al cliente al aceptar, y limpieza total con **0 residuos**.
- **Verificación en navegador real (staging):** **5 / 5 flujos aprobados** con cuenta temporal aislada (eliminada al finalizar, **0 datos residuales**):
  1. **Usuarios (Jefe):** casilla `"Puede cotizar sin cliente"` marcada en `OP141 Empresa` y desmarcada en vendedor normal.
  2. **Vendedor normal:** no ve el botón `"Cotizar sin cliente"`.
  3. **Sin cliente (vacío):** guarda y envía `COT-11062`; la tarjeta muestra `"Cliente general"` + etiqueta `"Sin cliente"`.
  4. **Sin cliente (referencia rápida + precio personalizado):** `"Sr. Carlos / WhatsApp"` + precio `"Otro"` (`$12.50`) funciona sin errores.
  5. **Pasar a Despacho:** bloque `"Asignar cliente (obligatorio para despachar)"` mantiene deshabilitado `"Confirmar despacho"` hasta elegir cliente; tras seleccionar cliente y pago, crea el despacho (`HTTP 200`) vinculado correctamente.
- **Detalles visuales pulidos tras la prueba en navegador:**
  - En el resumen del Paso 3 y Paso 4 ("Cotización enviada") ahora se muestra el nombre rápido o `"Cliente general"` en vez de quedar en blanco.
  - El botón selector de cliente dentro del modal de despacho ahora dice `"Elegir o buscar cliente... · Obligatorio"` y su título dice `"Asignar cliente para este despacho"` en vez de los textos de facturación.

## Impacto en probadores y vigilantes automáticos (regla OP-2026-105)

| Probador / Vigilante | ¿Afectado? | Detalle |
|---|---|---|
| **Verificador diario en staging (12:00 a. m.)** | No | Solo replica ventas reales aprobadas (despachos), que siguen exigiendo cliente obligatorio. |
| **Probador nocturno completo en staging (1:00 a. m.)** | No | Columna nueva opcional (`NULL`) y cotizaciones con cliente siguen exactamente igual. |
| **Auditor de saldos y comisiones en producción (2:00 a. m.)** | No | Ningún despacho, deuda ni comisión puede nacer sin cliente. |
| **Pruebas automáticas (`vitest`)** | Sí, ampliadas | Se agregó `cotizarSinClienteOp141.test.js` (6 pruebas). |
| **Avisos programados (`wrangler.toml`)** | No | Sin cambios en tareas programadas. |
