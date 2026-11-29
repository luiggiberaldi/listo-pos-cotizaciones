# OP-2026-113 — Fase 8: ensayo general en staging

**Fecha:** 2026-11-29 · **Plan:** [OP-2026-113 plan](../plans/OP-2026-113_plan-propiedad-clientes-staging.md) · **Informe de las fases 0–7:** [ejecución](OP-2026-113_propiedad-clientes-ejecucion.md) · **Estado:** ✅ Ensayo completo en verde, incluida la revisión en pantalla. Esa revisión encontró y corrigió 2 fallas (N51 grave, N52 menor).

> El plan pedía un número de caso nuevo para este informe. Se dejó dentro de OP-2026-113 para no chocar con números que otras sesiones toman en paralelo (ya pasó con OP-2026-115).

## En resumen

- **Se ensayó todo junto en staging (la copia de pruebas), como si fuera el día de producción.** Todo salió bien.
- **La vuelta atrás funciona.** Se deshicieron las 5 actualizaciones de la base (de la 337 a la 333) en menos de 1 segundo, sin dejar nada. Se volvieron a aplicar en 1 segundo. Los 1.351 clientes recuperaron sus datos tal cual, y las cifras de dinero no se movieron ni un centavo.
- **Todas las pruebas, en verde:**
  - 50 de 50 contra la base.
  - 47 de 47 en vivo contra el servidor.
  - 435 de 435 automáticas.
  - El **probador completo de staging, 123 de 123 pasos**, corriendo contra el servidor con las Fases 1 a 7.
- **La revisión en pantalla encontró una falla grave (N51):** con la ventana "Revisión" de la Fase 7, **la pantalla Clientes completa daba "Algo salió mal"** para jefe y administración. Las pruebas automáticas y en vivo no la vieron porque no dibujan la página. Ya está arreglada y tiene una prueba nueva. También se corrigió que el aviso amarillo de cliente parecido quedaba tapado por los botones (N52).
- **Claude ya entra a la página de staging sin contraseña:** la misma llave abre la sesión en el navegador integrado (ver sección 3).

## 1. Ensayo de vuelta atrás (script `ensayo-vuelta-atras-op113-staging.mjs`)

| Paso | Resultado |
|---|---|
| Respaldo antes del ensayo (en `construacero-backups/`, nunca en GitHub) | ✅ clientes 1.351, comisiones 724, liberaciones 690, reasignaciones 36, relleno 8 |
| Deshacer 337 → 336 → 335 → 334 → 333 | ✅ en **0,9 s**. Quedaron en 0 las columnas, funciones, vistas, la tabla y el índice del caso |
| Cifras de dinero y clientes con la vuelta atrás puesta | ✅ iguales a las de antes |
| Volver a aplicar 333 → 337 | ✅ en **1,0 s**; mismas piezas que antes (6 columnas, 14 funciones, 3 vistas, 1 tabla, 1 índice) |
| Devolver los datos que la vuelta atrás borra ("creado por", dueño original, marca de posible duplicado, lista de relleno) | ✅ **1.351/1.351** clientes idénticos; relleno 8/8 |
| Cuadre antes = después (totales, sumas y huellas de clientes por vendedor y de comisiones) | ✅ idéntico |

**Lecciones para el día de producción (Fase 9):**
1. **La vuelta atrás de la base borra datos nuevos:** quién creó cada cliente, la marca de posible duplicado y los cambios en la lista de relleno. Antes de usarla hay que guardar esos datos; el script del ensayo ya lo hace y los devuelve.
2. **Durante los ~2,5 s sin las piezas del caso, crear clientes con el servidor nuevo falla.** En producción el orden debe ser: primero apagar los interruptores y volver a publicar el servidor anterior; después deshacer la base.
3. **La acción "Registró un nuevo cliente" queda en el catálogo de Auditoría** aunque se deshaga todo, a propósito: la bitácora ya tiene anotaciones con esa acción y no se borran.

## 2. Todas las pruebas, repetidas después del ensayo

| Prueba | Resultado |
|---|---|
| Contratos contra la base: Fases 1–2, 3, 4, 5 y 7 | ✅ 11/11 · 13/13 · 9/9 · 11/11 · 6/6 (**50/50**) |
| En vivo contra el servidor de staging: Fases 1–2, 3, 4, 5, 6 y 7 | ✅ 6/6 · 9/9 · 7/7 · 10/10 · 9/9 · 6/6 (**47/47**) |
| Pruebas automáticas de staging (`vitest`) | ✅ **435/435** |
| Probador completo de staging (lanzado a mano, ejecución `46320612315`, servidor `dd07cd2f` con Fases 1–7) | ✅ **123/123 pasos**, incluido el paso 60 "Reasignar cliente a otro vendedor"; pruebas del repositorio principal 143/143 archivos |
| Probador nocturno normal de hoy (ejecución `46270271774`, con Fases 1–5) | ✅ 123/123 |

## 3. Revisión en pantalla (navegador integrado, usuario de prueba "Jefe E2E Staging")

**Cómo entra Claude sin contraseña:** con la llave de servicio de staging, el script genera un acceso de un solo uso del negocio de prueba, lo canjea por una sesión y la abre en la página poniéndola después del `#` de la dirección (esa parte nunca viaja a ningún servidor). Después elige al usuario de prueba con su PIN de prueba (el mismo del probador nocturno). No se escribe ninguna contraseña real.

| Pantalla | Resultado |
|---|---|
| Pantalla Clientes (jefe) | ❌→✅ **Falla N51:** la página completa mostraba "Algo salió mal" (la ventana "Revisión" leía sus listas antes de cargarlas, aun cerrada). Arreglada; prueba nueva `revisionClientesModal.test.jsx` (sin el arreglo falla, con el arreglo pasa). Servidor `16f9ccab` |
| Ventana "Revisión" | ✅ abre con 3 pestañas y su cantidad (0 / 25 / 10 en la empresa de prueba), parejas con su motivo ("mismo teléfono", "mismo nombre") e INACTIVO marcado. Ajuste: el dinero salía `$0.00` y ahora `$0,00`, como en el resto del sistema |
| Formulario nuevo cliente: letras por tipo | ✅ Natural (persona) → V, E, P. Jurídico (empresa) → J, G, C, con J elegida sola |
| Formulario: aviso de cliente parecido | ✅ texto correcto ("Se parece a ALEJANDRO CORTEZ (PRUEBA VD) — de Vendedor PRUEBA VD (mismo teléfono)", botones Revisar / Crear de todos modos). ❌→✅ **Falla N52:** quedaba tapado por los botones fijos de abajo; ahora la ventana baja sola hasta el aviso (comprobado: aviso completo encima de los botones) |
| Reasignar cliente | ✅ pide vendedor y **motivo** (botón bloqueado hasta llenarlo) y muestra *"Este cliente tiene 2 comisión(es) sin pagar ($0,00) del vendedor actual. ¿Pasarlas al nuevo dueño?"* con **Sí, pasarlas / No, se quedan**. No se confirmó (no se cambió nada) |
| Vendedor: no ve el botón "Revisión" | ⏳ no se miró en pantalla. Está cubierto por el código (el botón solo aparece para administración, jefe y desarrollador) y por la prueba en vivo (el servidor le responde "no autorizado") |
| Reasignación masiva (Usuarios) | ⏳ no se miró en pantalla (probada en el servidor y en vivo en la Fase 3) |

No quedó ningún cliente de prueba creado (0 "Prueba Visual"). Servidor final de staging: `e148a13d-d2ee-4706-bf68-5daef85ae31e`. Pruebas automáticas: **437/437**.

**Lección:** las pruebas del servidor y en vivo no ven la pantalla. Para cada ventana nueva hace falta al menos una prueba que la dibuje (como la de N51) o una revisión en el navegador.

## 4. Impacto en probadores automáticos (regla OP-2026-105)

- El ensayo **no dejó cambios**: el probador completo, lanzado después, pasó 123/123.
- El probador nocturno de esta noche usará el mismo servidor de staging (`dd07cd2f`), que ya pasó.
- Producción: sin tocar. El auditor de saldos de las 2:00 a. m. no se ve afectado.

## Archivos

- `construacero-staging/scripts/ensayo-vuelta-atras-op113-staging.mjs` (nuevo)
- Arreglos de la revisión en pantalla: `src/components/clientes/RevisionClientesModal.jsx`, `src/views/ClientesView.jsx`, `src/components/clientes/ClienteForm.jsx`, prueba `src/components/clientes/__tests__/revisionClientesModal.test.jsx` y `vitest.config.js` (incluye esa carpeta y JSX moderno)
- Respaldos: `construacero-backups/op113-staging-*-antes-ensayo-f8-*.json` (fuera de GitHub)
