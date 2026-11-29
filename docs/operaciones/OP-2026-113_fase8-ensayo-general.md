# OP-2026-113 — Fase 8: ensayo general en staging

**Fecha:** 2026-11-29 · **Plan:** [OP-2026-113 plan](../plans/OP-2026-113_plan-propiedad-clientes-staging.md) · **Informe de las fases 0–7:** [ejecución](OP-2026-113_propiedad-clientes-ejecucion.md) · **Estado:** ✅ Ensayo técnico completo y en verde. ⏳ Falta la revisión en pantalla con una sesión iniciada (ver "Lo que falta").

> El plan pedía un número de caso nuevo para este informe. Se dejó dentro de OP-2026-113 para no chocar con números que otras sesiones toman en paralelo (ya pasó con OP-2026-115).

## En resumen

- **Se ensayó todo junto en staging (la copia de pruebas), como si fuera el día de producción.** Todo salió bien.
- **La vuelta atrás funciona.** Se deshicieron las 5 actualizaciones de la base (de la 337 a la 333) en menos de 1 segundo, sin dejar nada. Se volvieron a aplicar en 1 segundo. Los 1.351 clientes recuperaron sus datos tal cual, y las cifras de dinero no se movieron ni un centavo.
- **Todas las pruebas, en verde:**
  - 50 de 50 contra la base.
  - 47 de 47 en vivo contra el servidor.
  - 435 de 435 automáticas.
  - El **probador completo de staging, 123 de 123 pasos**, corriendo contra el servidor con las Fases 1 a 7.
- **Lo que falta:** mirar las pantallas nuevas con una sesión iniciada. La página de staging pide correo y contraseña, y Claude no escribe contraseñas. Hace falta que inicies sesión en el navegador integrado; después Claude revisa cada pantalla por rol.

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

## 3. Revisión en pantalla por rol

| Pantalla | Rol | Estado |
|---|---|---|
| Reasignar cliente (motivo + Sí/No de comisiones) y reasignación masiva | administración / jefe | ⏳ pendiente |
| Formulario de cliente: aviso amarillo de cliente parecido | vendedor | ⏳ pendiente |
| Formulario de cliente: letras según Persona/Empresa y botón "Cambiar tipo a…" | vendedor / administración | ⏳ pendiente |
| Ventana "Revisión" (3 pestañas) | jefe / administración; el vendedor no debe ver el botón | ⏳ pendiente |

**Por qué está pendiente:** la página de staging pide correo y contraseña en la entrada. La "llave de entrada" de Claude sirve para el servidor, pero no inicia sesión en la página. **Lo que necesitas hacer:** abrir el navegador integrado de Claude (ya está en la página de staging), escribir tus datos de staging y avisar. Claude revisa el resto con los PIN de prueba de staging.

## 4. Impacto en probadores automáticos (regla OP-2026-105)

- El ensayo **no dejó cambios**: el probador completo, lanzado después, pasó 123/123.
- El probador nocturno de esta noche usará el mismo servidor de staging (`dd07cd2f`), que ya pasó.
- Producción: sin tocar. El auditor de saldos de las 2:00 a. m. no se ve afectado.

## Archivos

- `construacero-staging/scripts/ensayo-vuelta-atras-op113-staging.mjs` (nuevo)
- Respaldos: `construacero-backups/op113-staging-*-antes-ensayo-f8-*.json` (fuera de GitHub)
