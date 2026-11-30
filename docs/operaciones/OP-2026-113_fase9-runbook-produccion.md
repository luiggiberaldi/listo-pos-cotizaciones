# OP-2026-113 — Fase 9: guion del día de producción

**Fecha de preparación:** 2026-11-29 · **Plan:** [OP-2026-113 plan](../plans/OP-2026-113_plan-propiedad-clientes-staging.md) · **Informe de las fases 0–7:** [ejecución](OP-2026-113_propiedad-clientes-ejecucion.md) · **Ensayo:** [Fase 8](OP-2026-113_fase8-ensayo-general.md)
**Estado:** ✅ **Pasos 1–5 hechos en producción (2026-11-29/30)** (con el "sí" escrito del dueño, 11:10–11:15 p. m.), todo con interruptores apagados. Etapas de encendido (paso 6): **pendientes**, cada una necesita un "sí" nuevo.

## En resumen

- **Qué es:** la lista de pasos, en orden, para pasar a producción (el sistema que usan los clientes reales) lo que ya se probó en staging (la copia de pruebas): quién creó cada cliente, avisos de clientes repetidos, tipo de cliente según la letra del documento y reasignar clientes llevando las comisiones sin pagar.
- **Todo llega apagado.** El código nuevo trae tres "interruptores" y los tres vienen apagados. Publicarlo no cambia nada visible para los vendedores, salvo dos cosas que no tienen interruptor: queda anotado quién creó cada cliente y un RIF escrito distinto (con puntos o guiones) ya cuenta como repetido.
- **El orden importa:** primero se actualiza la base de datos (el "archivador" donde se guardan los datos) y **después** se publica el código. Para deshacer, al revés: primero se vuelve al código anterior y después se deshace la base.
- **Cuidado: en producción, aprobar la solicitud de cambio (fusionar a `main`) publica sola la página y el servidor.** Por eso la base se actualiza **antes** de fusionar.
- **Encendido por etapas:** día 1, reasignación con comisiones + avisos de cliente parecido ("avisar"); unos días después, tipo de documento estricto; a los 3–5 días sin quejas, avisos en modo "bloquear".

## 0. Antes de empezar (quién y qué)

| Necesario | Dónde |
|---|---|
| "Sí" escrito del dueño para el día de producción | En el chat |
| Solicitud de cambio (PR) en borrador de esta fase | [#111](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/111) (commit `2ca0669d`) |
| Llave de acceso a producción en el archivo `.env` de la carpeta principal (`SUPABASE_ACCESS_TOKEN_PRODUCCION`) | La usa el script de respaldo; nunca se imprime |
| Carpeta de respaldos fuera de GitHub | `C:/Users/luigg/Desktop/construacero-backups/` |
| Horario | Fuera de horas de venta (después de las 6:00 p. m. o domingo). No cerca de la 1:00–2:00 a. m. (probador nocturno y auditor de saldos) |

**Las migraciones** (cada una es como una "actualización del manual de instrucciones" de la base) están en `supabase/migrations/`:

| # | Archivo | Qué hace | Vuelta atrás | Datos que la vuelta atrás borra |
|---|---|---|---|---|
| 1 | `323_clientes_creado_por.sql` | Columnas "creado por" y "dueño original"; rellena el dueño original de los 1.325 clientes; acción `CREAR_CLIENTE` en el catálogo de Auditoría | `323_clientes_creado_por_rollback.sql` | creado por, dueño original |
| 2 | `324_reasignar_cliente_atomico.sql` | Funciones de reasignación "todo o nada" que pasan comisiones sin pagar | `324_…_rollback.sql` | nada |
| 3 | `325_clientes_rif_normalizado.sql` | RIF normalizado y bloqueo de RIF repetido en la base. **Se detiene sola si hay RIF repetidos** (hoy: 0) | `325_…_rollback.sql` | nada (se recalcula) |
| 4 | `326_clientes_parecidos.sql` | Búsqueda de clientes parecidos, lista de "valores de relleno" (con cámara de Auditoría) y marca de posible duplicado | `326_…_rollback.sql` | marca de posible duplicado, cambios en la lista de relleno |
| 5 | `327_clientes_informes_revision.sql` | Tres listados de solo lectura para la ventana "Revisión" | `327_…_rollback.sql` | nada |

Comprobado el 2026-11-29 en producción (solo lectura): los números 323–327 están libres en `main` y en todas las ramas; existen todas las tablas, columnas y piezas que usan (`trg_clientes_updated`, `trg_auditoria_camara`, `registrar_cambio_auditoria`, `auditoria_catalogo`, índice `ux_comisiones_despacho_vendedor`, relación `clientes_vendedor_id_fkey`); ningún nombre nuevo está ocupado; PostgreSQL 17.6.

## 1. Auditoría previa (solo lectura) 🟢

1. Sacar la "foto" de cifras: en la carpeta `construacero-staging` correr `node scripts/cuadre-op113.mjs --sql`, copiar la consulta y ejecutarla en producción **solo lectura** (herramienta de Supabase, SELECT). Guardar el resultado como `construacero-backups/op113-produccion-foto-antes-AAAA-MM-DD.json`.
2. Compararla con la foto de referencia del 2026-11-29. Si algo muy distinto aparece (p. ej. RIF repetidos > 0), **parar**:

| Cifra | 2026-11-29 |
|---|---|
| clientes_total / inactivos | 1.325 / 8 |
| rif_repetidos_normalizados | **0** (si es > 0, la migración 325 se detendrá: resolver antes) |
| natural_con_j / juridico_con_v_e | 128 / 2 (= los **130 tipos cruzados**) |
| comisiones_total / suma | 1.845 / $24.603,71 |
| comisiones con pago | 0 |
| comisiones_distintas_dueno | 29 |
| reasignaciones | 54 |
| huella_clientes_por_vendedor | `cad00dfe2faf4e8d1d3347dbed110bcc` |
| huella_comisiones | `efa55fd703e065a095cf3418f8f6eb47` |

(Es normal que clientes y comisiones hayan crecido; lo que importa es tomar la foto el mismo día, justo antes.)

## 2. Respaldo (solo lectura de producción, archivo fuera de GitHub) 🟢

Desde la carpeta principal (`construacero`, en `main`):

```
node scripts/backup-release17-produccion.mjs C:/Users/luigg/Desktop/construacero-backups/op113-produccion-AAAA-MM-DD --tablas=clientes,comisiones,comision_liberaciones,reasignaciones_clientes,notas_despacho,usuarios,auditoria_catalogo
```

- Debe terminar con `manifiesto.json` (conteos + huellas por tabla) y `evidencia.txt`. Verificar que los conteos coinciden con la foto del paso 1.
- Además, en el panel de Supabase confirmar que existe el respaldo automático del día (red de seguridad para las 26 tablas).
- **Nunca** subir estos archivos a GitHub.

## 3. Actualizar la base (migraciones) 🔴 necesita el "sí"

Aplicar **en este orden**, una por una, y verificar cada una antes de seguir: 323 → 324 → 325 → 326 → 327. Cada archivo trae su propio `BEGIN … COMMIT`: si algo falla, esa migración no deja nada a medias.

Verificación después de la 327 (solo lectura):
- 6 columnas nuevas en `clientes` (`creado_por`, `creado_por_nombre`, `dueno_original_id`, `dueno_original_fuente`, `rif_normalizado`, `posible_duplicado_de`), 1 tabla (`clientes_valores_relleno`, 8 valores), 3 vistas, el índice `clientes_cuenta_rif_normalizado_uniq`.
- Ningún cliente sin `dueno_original_fuente`.
- Cuadre: repetir la foto. **No deben cambiar:** clientes_total, clientes_inactivos, comisiones_total, comisiones_suma, comisiones_distintas_dueno, huella_clientes_por_vendedor, huella_comisiones.

Mientras la base está nueva y el servidor sigue siendo el anterior, todo sigue funcionando: la base llena sola "creado por" con la identidad del operador. Único detalle: si alguien intenta crear un cliente con un RIF repetido escrito distinto, verá un error técnico en vez del mensaje amable (dura solo hasta publicar el código).

## 4. Publicar el código 🔴 necesita el "sí"

1. Quitar el modo borrador del PR, revisar que las pruebas automáticas estén en verde y **fusionar a `main`**.
2. Eso dispara solo: GitHub Actions publica el servidor (`deploy-worker.yml`) y Vercel publica la página. Esperar ambos en verde.
3. Anotar el número del PR, el commit y el identificador de la versión del servidor (lo muestra el registro de GitHub Actions / panel de Cloudflare) en el informe. **Ese identificador es el que se usará si hay que volver atrás.** Anotar también la versión anterior.

Los interruptores siguen apagados (`REASIGNAR_MUEVE_COMISIONES="false"`, `CLIENTES_ANTIDUPLICADO_MODO="apagado"`, `TIPO_DOCUMENTO_ESTRICTO="false"` en `wrangler.toml`).

## 5. Comprobación en vivo con todo apagado 🟢

Con un usuario de administración o jefe:
- Abrir **Clientes**: la pantalla carga (falla N51 de staging ya corregida y con prueba). Botón **Revisión** visible solo para el desarrollador (desde 2026-11-30); abre con 3 pestañas. Esperado en la pestaña "Datos a corregir": unos **130 clientes con tipo cruzado** + los que tengan teléfono de un trabajador.
- Crear un cliente de prueba claramente marcado ("PRUEBA OP113 — BORRAR") y comprobar en la base que tiene `creado_por` con el operador y `dueno_original_fuente = 'registro'`; en Auditoría aparece "Registró un nuevo cliente". Desactivarlo después.
- Intentar crear otro con el mismo RIF escrito con puntos o guiones → mensaje "Ya existe un cliente con ese RIF/cédula: … asignado a …".
- Un vendedor **no** puede crear un cliente a nombre de otro vendedor (queda a su nombre).
- Reasignar un cliente: con el interruptor apagado funciona igual que antes (sin la pregunta de comisiones).

## 6. Encendido por etapas 🔴 cada etapa necesita el "sí"

Encender un interruptor = cambiar su valor en `wrangler.toml` en una solicitud de cambio pequeña y fusionarla (se publica sola). Una etapa por vez.

| Etapa | Cuándo | Cambio | Qué notará el equipo | Qué vigilar |
|---|---|---|---|---|
| A ([plan detallado](../plans/OP-2026-113_plan-etapa-A-avisar-y-reasignar.md)) | Día 1 | `REASIGNAR_MUEVE_COMISIONES = "true"` y `CLIENTES_ANTIDUPLICADO_MODO = "avisar"` | Al reasignar: piden **motivo** y preguntan si pasar las comisiones sin pagar (decisión D1). Al crear: aviso amarillo si se parece a otro cliente (no bloquea; queda marcado para Revisión) | Que las reasignaciones guarden el historial; suma total de comisiones igual antes y después; ventana Revisión con los marcados |
| B | 1–3 días después, **avisando antes al equipo** | `TIPO_DOCUMENTO_ESTRICTO = "true"` | Natural solo con V/E/P, Jurídico solo con J/G/C. **Los 130 clientes con tipo cruzado pedirán corrección cuando alguien los edite** | Quejas al editar clientes viejos; administración puede ir limpiándolos desde Revisión (decisión D5) |
| C | Tras 3–5 días sin quejas en "avisar" | `CLIENTES_ANTIDUPLICADO_MODO = "bloquear"` | Un vendedor ya no puede crear un cliente con el mismo teléfono o documento que otro, ni con el teléfono de un trabajador; administración/jefe sí (queda marcado) | Vendedores bloqueados por error (p. ej. teléfonos compartidos legítimos → agregarlos a la lista de relleno) |

Después de cada etapa: repetir la foto. Con la reasignación encendida es **normal** que cambien `comisiones_distintas_dueno`, `huella_clientes_por_vendedor` y `huella_comisiones` (cambian de manos); **no** deben cambiar `comisiones_total` ni `comisiones_suma`.

## 7. Vuelta atrás (si algo sale mal) — en ESTE orden

**Escalón 1 — apagar (segundos, sin tocar la base).** Volver a poner los tres interruptores apagados en `wrangler.toml` y publicar. Si urge, desde el panel de Cloudflare o con `wrangler rollback` volver a la versión anterior del servidor anotada en el paso 4.

**Escalón 2 — volver al código anterior.** Revertir el PR en GitHub (botón "Revert") y fusionar la reversión: se publican solos el servidor y la página anteriores. Esperar ambos en verde **antes** de tocar la base. (Lección del ensayo: si se deshace la base con el servidor nuevo publicado, crear clientes falla.)

**Escalón 3 — deshacer la base (solo si hace falta).**
1. **Guardar primero lo que la vuelta atrás borra** (no está en ningún otro lado):
   ```
   node scripts/backup-release17-produccion.mjs C:/Users/luigg/Desktop/construacero-backups/op113-produccion-antes-vuelta-atras-AAAA-MM-DD --tablas=clientes,clientes_valores_relleno
   ```
   Eso guarda, por cliente, "creado por", nombre de quien lo creó, dueño original, su fuente y la marca de posible duplicado, y la lista de relleno completa.
2. Aplicar en orden inverso: `327_…_rollback` → `326_…_rollback` → `325_…_rollback` → `324_…_rollback` → `323_…_rollback`. (En staging tardó 0,9 s.)
3. Comprobar que no queda nada del caso (columnas, funciones `op113_*`, vistas, tabla, índice) y repetir la foto: cifras de dinero iguales.
4. La acción "Registró un nuevo cliente" **queda en el catálogo de Auditoría** si ya hay anotaciones con ella (a propósito: la bitácora no se borra).

**Escalón 4 — restaurar el respaldo del paso 2.** Último recurso, con decisión explícita del dueño. Nota verificada: la restauración del sistema (`restaurar_respaldo_atomico`) manda la marca `X-Audit-Skip: 1`, que los disparadores nuevos reconocen, así que restaurar no choca con la regla de "creado por no se puede cambiar".

**Volver a aplicar después de una vuelta atrás:** migraciones 323 → 327 otra vez y devolver los datos guardados en el escalón 3.1 (como hizo el ensayo de staging, `ensayo-vuelta-atras-op113-staging.mjs`).

## 8. Impacto en probadores e inspectores automáticos (regla OP-2026-105)

| Probador | ¿Afectado? | Por qué / qué hacer |
|---|---|---|
| **Auditor de saldos y comisiones en producción (2:00 a. m.)** | No debería fallar | Solo mira reglas de dinero de cada comisión (sumas internas, pagos, duplicados despacho+vendedor, comisión sin despacho). Pasar una comisión de vendedor no cambia su monto; la reasignación nunca pasa una comisión si el nuevo dueño ya tiene una en ese despacho, así que no crea duplicados. **Vigilar la primera noche después de la etapa A.** No se hizo ningún ajuste al auditor |
| Verificador diario de ventas en staging (12:00 a. m.) | No | Staging ya tiene las Fases 1–7 desde la Fase 8; este cambio no toca staging |
| Probador nocturno completo en staging (1:00 a. m.) | No | Ídem (pasó 123/123 con las Fases 1–7). Corre también las pruebas del repositorio principal: ahora son 145 archivos (2 nuevos), todos en verde |
| Pruebas automáticas `vitest` de producción | Sí, actualizadas | Nuevas: `clientesPropiedadOp113.test.js` y `revisionClientesModal.test.jsx`. Ajustada: `auditoriaCoberturaOp110.test.js` lee también la 323 (donde está `CREAR_CLIENTE`) |
| Avisos programados del servidor (`wrangler.toml`: cobranza 8:00 a. m., limpieza nocturna) | No | No se tocaron los horarios; solo se agregaron los 3 interruptores |

## 9. Después del día de producción

- Completar en el [informe de ejecución](OP-2026-113_propiedad-clientes-ejecucion.md): PR, commit, versión del servidor, fotos antes/después, etapa encendida y fecha.
- Actualizar la fila de OP-2026-113 en [REGISTRO.md](REGISTRO.md) y el estado de la Fase 9 en el plan.
- Pendiente aparte (decisión D4): las 3 comisiones mal asignadas ($2,13) en su propio caso.
- Administración: corregir los clientes con teléfono de un trabajador y los 130 tipos cruzados desde la ventana Revisión.

## Bitácora del día de producción (2026-11-29)

| Hora (Venezuela) | Paso | Resultado |
|---|---|---|
| 11:10 p. m. | 1. Foto de cifras | Idéntica a la referencia (1.325 clientes, 1.845 comisiones, $24.603,71, huellas `cad00dfe…` / `efa55fd7…`). Guardada en `construacero-backups/op113-produccion-foto-antes-2026-11-29.json` |
| 11:11 p. m. | 2. Respaldo | `construacero-backups/op113-produccion-2026-11-29/` (8,7 MB): clientes 1.325, comisiones 1.845, liberaciones 719, reasignaciones 54, despachos 2.938, usuarios 15. SHA-256 datos `c68958ad…`. `auditoria_catalogo` no entró (el script exige columna `id`); la migración solo le agrega `CREAR_CLIENTE`, que la vuelta atrás quita |
| 11:12 p. m. | 3. Migraciones 323 → 327 | Las 5 aplicadas, ~1,4 s cada una, sin errores. Verificado tras cada una: 6 columnas, 9 funciones del caso, índice de RIF, tabla de relleno (8) con cámara, 3 vistas; el navegador no puede llamar a la reasignación ni leer las vistas |
| 11:13 p. m. | Cuadre después de la base | **Idéntico** (clientes, inactivos, comisiones, suma, distintas al dueño 29, reasignaciones 54, ambas huellas). Fecha de actualización de los clientes intacta |
| 11:13 p. m. | Ventana Revisión (datos) | 3 comisiones a nombre de otro vendedor ($2,13 — caso aparte D4), 89 parejas de posibles duplicados, 130 tipos cruzados, 6 clientes con teléfono de un trabajador |
| 11:14 p. m. | 4. Publicación | PR [#111](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/111) fusionada (commit `0139eeb0`). Servidor publicado: versión **`1db468f2-9763-4c99-80c9-4a01ac5c0060`** (anterior, para volver atrás: **`ccb2c360-72f1-435f-b2e4-cce1aabae14b`**). Vercel en verde. Interruptores confirmados en el registro: `false` / `apagado` / `false`. Rutas nuevas responden 401 sin sesión (existen) |
| 12:07 a. m. (30/11) | 5. Comprobación en pantalla | ✅ El dueño confirmó "todo bien": pantalla Clientes carga y muestra Revisión. Cliente de prueba "Prueba" (V999.999.999) creado por el jefe: en la base quedó `creado_por` = el jefe, `creado_por_nombre` = su nombre, `dueno_original_fuente = registro`, y en Auditoría "Cliente \"Prueba\" registrado" (`CREAR_CLIENTE`). El servidor consultó parecidos (modo apagado, sin aviso), como se esperaba. Pendiente: desactivar ese cliente de prueba |
| 30/11 | Cambio pedido por el dueño al ver la pantalla | El botón **Revisión** y la ruta `/api/clientes/revision` quedan **solo para el desarrollador** (antes: administración, jefe y desarrollador). Pruebas 1.414/1.414. Staging no se cambió (sigue mostrándolo a administración y jefe) |
