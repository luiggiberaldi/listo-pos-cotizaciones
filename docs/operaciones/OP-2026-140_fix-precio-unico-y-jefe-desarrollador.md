# OP-2026-140 — Corrección de precio personalizado en productos de 1 precio y permiso de fábrica para Jefe y Desarrollador

**Fecha:** 2026-12-08 · **Estado:** ✅ **Publicado en producción el 2026-12-08** (0 cambios en BD; 17/17 pruebas automáticas y 3/3 navegador real staging OK) · **Solicitud / commit:** [#146](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/146)

## En resumen

- **Qué se hizo:** se corrigió el error que cerraba la pantalla de **Cotizaciones** ("Algo salió mal") al agregar un producto de **un solo precio** usando un usuario con permiso de editar precios, se habilitó el botón **"Otro precio"** en **Venta rápida** también para productos de un solo precio, y se incluyó el permiso de editar precios **de fábrica** para los roles **Jefe** y **Desarrollador**.
- **Qué significa para el negocio:** **EMPRESA**, **Jefe** y **Desarrollador** pueden poner precios personalizados en **todos** los productos de inventario (tengan 1, 2 o 3 precios), sin bloqueos ni cierres inesperados, y volver al precio de lista con un toque.
- **Estado y siguiente paso:** probado en staging local y listo para publicar a producción cuando el dueño apruebe.

---

## 1. Qué cambió para el negocio

- **Cotizaciones (`CotizacionCesta`):** al agregar un producto que solo tiene un precio de lista (sin Precio 2 ni Precio 3), la pantalla ya no se cae; muestra el botón **`P1`** (precio de lista) junto a **`Otro`** para editar libremente o volver al precio normal.
- **Venta rápida (`VentaRapidaView`):** el botón **`Otro precio`** ahora aparece en **todos** los productos de inventario (antes solo salía en productos con 2 o 3 precios).
- **Roles Jefe y Desarrollador:** tienen la opción de editar precios **activa de fábrica** en Cotizaciones, Venta rápida y en el servidor (sin necesidad de activarla manualmente). En la pantalla **Usuarios**, la casilla aparece marcada y bloqueada indicando que viene incluida de fábrica para esos dos roles.

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Pruebas:**
  - Automáticas (`vitest`): **13/13 en verde** (`precioPersonalizadoOp139.test.js`, `auditoriaCoberturaOp110.test.js`, `documentacionOp127.test.js`) + `npm run build` sin errores.
  - Navegador real en staging (`spupqgkdsgohxxfoxydl`): **3/3 escenarios aprobados** sin guardar datos residuales:
    1. **EMPRESA en Cotizaciones (producto de 1 precio):** sin error en pantalla; aparecen `P1` y `Otro`; al poner `$0.50` muestra etiqueta `Personalizado` y aviso amarillo bajo costo; al tocar `P1` vuelve al precio de lista (`$1.60`).
    2. **EMPRESA en Venta rápida (producto de 1 precio):** aparecen `Detal` y `Otro precio` y el editor abre correctamente.
    3. **Jefe (`Enzo Patti`) de fábrica:** tiene el botón `Otro` activo sin activar permisos manuales.
- **Respaldo previo:** No aplica (0 cambios en base de datos ni migraciones).
- **Probadores automáticos:**

| Probador / Vigilante | ¿Afectado? | Detalle |
|---|---|---|
| **Verificador diario en staging (12:00 a. m.)** | No | No cambia el formato de guardado de cotizaciones ni despachos. |
| **Probador nocturno completo en staging (1:00 a. m.)** | No | No cambia rutas, tablas ni respuestas del servidor para flujos existentes. |
| **Auditor de saldos y comisiones en producción (2:00 a. m.)** | No | No toca reglas de comisiones ni saldos. |
| **Pruebas automáticas (`vitest`)** | Sí, ampliadas | Se amplió `precioPersonalizadoOp139.test.js` para validar permiso de fábrica en `jefe` y `desarrollador`. |
| **Avisos programados (`wrangler.toml`)** | No | Sin cambios en tareas programadas. |

---

## 3. Detalle técnico (referencia para la IA)

- `api/handlers/cotizaciones.js`: `puedeEditarPrecios(operador)` ahora incluye de fábrica los roles `jefe` y `desarrollador` además de `operador.permisos.editar_precios_cotizacion`.
- `src/components/cotizaciones/CotizacionBuilder.jsx` y `src/views/VentaRapidaView.jsx`: `puedeEditarPrecios` incluye `['jefe', 'desarrollador'].includes(perfil?.rol)`.
- `src/components/cotizaciones/CotizacionCesta.jsx`: lectura segura de `precios?.p1` con respaldo a `it.precioListaUsd || it.precioUnitUsd` cuando el producto no tiene entrada en `preciosMap` (productos de 1 solo precio), excluyendo ítems `manual-*`.
- `src/views/VentaRapidaView.jsx`: el bloque de selector de precios y botón **"Otro precio"** (escritorio y móvil) se muestra también cuando `puedeEditarPrecios && it.productoId` aunque no exista `preciosMap[it.productoId]`, sin aplicar doble markup al precio de referencia.
- `src/views/UsuariosView.jsx`: en crear y editar usuario, la casilla `editar_precios_cotizacion` aparece marcada y deshabilitada con nota explicativa cuando el rol es `jefe` o `desarrollador`.
- `api/handlers/__tests__/precioPersonalizadoOp139.test.js`: cobertura de `jefe` y `desarrollador` de fábrica y `administracion` sin permiso por defecto.
