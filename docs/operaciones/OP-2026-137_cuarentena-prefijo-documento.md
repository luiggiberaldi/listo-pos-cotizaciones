# OP-2026-137 — Cuarentena de clientes con mismo número de documento y distinto prefijo

**Fecha:** 2026-12-07 · **Rama:** `feat/op-137-cuarentena-prefijo-documento` · **Plan:** [plan](../plans/OP-2026-137_plan-cuarentena-prefijo-documento.md)
**Estado:** ✅ **Publicado en producción el 2026-12-07** ([PR #143](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/143) · migración `331` aplicada en `oyfyuszgjwcepjpngclv` tras respaldo de 1.370 clientes en `construacero-backups/op137-produccion-2026-12-07/`; 158/158 suites de pruebas en verde).

## En resumen

- Se construyó la **cuarentena automática** para clientes nuevos cuyo número de documento coincide con otro cliente existente pero con distinta letra (por ejemplo `V-12345678` vs. `J-12345678`).
- Si lo crea un **vendedor** (u otro rol distinto a Administración/Jefe), el cliente nace **desactivado** (`pendiente_revision_duplicado = true`) y se envía una **notificación push** a **Administración y Jefe**.
- Si lo crea **Administración o Jefe**, ven un aviso amarillo de confirmación y, al aceptar, se crea **activo de una vez**.
- En la pantalla de **Clientes**, solo **Administración y Jefe** ven el botón **"Por revisar"** con contador y la ventana de comparación lado a lado con **2 botones**: **No es duplicado · Activar** o **Sí es duplicado · Descartar**.

## Cambios realizados

1. **Base de datos (`331_op137_cuarentena_duplicados_prefijo.sql` + vuelta atrás):**
   - Columnas `pendiente_revision_duplicado` y `revision_duplicado_motivo` en `clientes` + índice parcial.
   - Función `buscar_mismo_numero_distinto_prefijo(...)` respetando `clientes_valores_relleno` y excluyendo clientes `personal`.
   - Acciones `APROBAR_CLIENTE_CUARENTENA` y `DESCARTAR_CLIENTE_CUARENTENA` agregadas a `auditoria_catalogo`.
2. **Servidor (`api/handlers/clientes.js`, `worker.js`):**
   - `handleBuscarParecidos` devuelve `documento_otro_prefijo` e indica `ira_a_cuarentena: true` si el operador no es Administración ni Jefe.
   - `handleCrearCliente` pone en cuarentena (`activo: false`) y dispara push a `['administracion', 'jefe']`; para Administración/Jefe lo crea activo.
   - `handleActivarCliente` bloquea con `403` reactivar clientes en cuarentena por la vía normal.
   - Nuevas rutas `GET /api/clientes/cuarentena`, `POST /api/clientes/cuarentena/resolver` (solo `administracion` y `jefe`) y `GET /api/clientes/cuarentena/avisos` (avisos en vivo al vendedor con la decisión), con registro en Auditoría 2.0 y notificación push filtrada por empresa y usuarios activos (`notificarPush.js`).
3. **Pantallas (`ClienteForm.jsx`, `ClienteCard.jsx`, `CuarentenaClientesModal.jsx`, `ClientesView.jsx`, `AppLayout.jsx`, `BottomNav.jsx`, `useClientes.js`, `useAvisosCuarentena.js`, `useRealtimeSync.js`, `notificationService.js`):**
   - Aviso claro al vendedor antes y después de enviar un cliente a revisión.
   - Etiqueta `EN REVISIÓN` en tarjetas en cuarentena (sin botón de reactivación normal), y botón de **Eliminar / Reactivar clientes** habilitado también para el rol `administracion` (con los 3 candados existentes: deuda bloquea, historial solo desactiva, sin historial elimina).
   - Botón limpio **"Por revisar"** con contador rojo en la esquina superior derecha (solo Administración y Jefe) + contador rojo en el menú lateral y barra inferior móvil.
   - Modal ancho (`max-w-3xl`) de comparación lado a lado con orden cronológico (`1.º Creado · Más antiguo` vs. `2.º Nuevo · En espera`), fecha/hora de Venezuela, `Registrado por`, bloque destacado de **Dueño actual** con su color, código `#` del cliente, coincidencias automáticas, historial de ventas/deuda y **confirmación en línea obligatoria** antes de activar o descartar.
   - Avisos en vivo en campanita + sonido + toast tanto para Administración/Jefe (cuando entra un cliente a cuarentena) como para el vendedor (cuando deciden aprobar o descartar su cliente).

## Verificación realizada

- **Pruebas automáticas (`vitest`):** 67/67 en verde:
  - `clientesCuarentenaOp137.test.js` (7/7)
  - `clientesPropiedadOp113.test.js` (52/52)
  - `auditoriaCoberturaOp110.test.js` (4/4, incluye validación del catálogo `331`)
  - `auditFase0Op109.test.js` (4/4)
- **Compilación de pantallas (`npm run build`):** completada sin errores.
- **Prueba en vivo en staging (`spupqgkdsgohxxfoxydl`):** ✅ 10/10 comprobaciones pasadas el 2026-12-07:
  - Migración `331` aplicada sin errores (`2` columnas, `1` función, `2` acciones en `auditoria_catalogo`).
  - Detección de `J-87654321` y `J-87654321-9` (dígito verificador) contra `V-87654321`.
  - Cero falsos positivos con misma letra (`V-87654321`) ni documentos de relleno (`J-00000000`).
  - Guardado desactivado en cuarentena (`activo = false`, `pendiente_revision_duplicado = true`), lectura en bandeja emparejada con el cliente existente y aprobación activando el cliente y sacándolo de cuarentena.
  - Clientes de prueba eliminados al finalizar (0 residuos en staging).
- **Prueba visual en navegador real (`http://localhost:4173` contra staging):** ✅ 5/5 pasos pasados el 2026-12-07 sin errores de consola:
  - Vendedor creó `J-87654321-9` existiendo `V-87654321` → vio aviso amarillo con botón **"Enviar a revisión"** → se guardó desactivado en cuarentena con aviso claro.
  - Administración vio el botón ámbar **"Por revisar 1"**, abrió la comparación lado a lado con los 2 botones (**Activar** / **Descartar**), aprobó y el cliente pasó a activo inmediatamente.
  - **Ajuste visual detectado y corregido:** se puso el campo de nota opcional arriba de los 2 botones en `CuarentenaClientesModal.jsx` para que ambos botones quepan siempre sin barra de desplazamiento horizontal.

## Impacto en probadores y vigilantes automáticos (regla OP-2026-105)

| Probador / Vigilante | ¿Afectado? | Detalle |
|---|---|---|
| **Verificador diario en staging (12:00 a. m.)** | No | Usa clientes ya existentes; no crea clientes duplicados por prefijo. |
| **Probador nocturno completo en staging (1:00 a. m.)** | Por confirmar en staging | Los clientes de prueba usan RIFs únicos; se confirmará al encender staging. |
| **Auditor de saldos y comisiones en producción (2:00 a. m.)** | No | No toca saldos, pagos ni comisiones. |
| **Pruebas automáticas (`vitest`)** | Sí, actualizadas | Se agregó `clientesCuarentenaOp137.test.js` y se sumó `331` a `auditoriaCoberturaOp110.test.js`. |
| **Avisos programados (`wrangler.toml`)** | No | Sin cambios en tareas programadas. |
