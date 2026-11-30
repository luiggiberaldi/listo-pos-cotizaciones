# OP-2026-113 — Plan: propiedad del cliente, anti-duplicados y comisiones al reasignar (empieza en staging)

- **Fecha del plan:** 2026-11-28 (ajustado el mismo día)
- **Estado:** 🔧 **En ejecución en staging (Fases 0–7 listas; Fase 8 completa).** Producción sin tocar (solo lecturas). Ver la tabla de la sección 8.
- **Origen:** borrador escrito en otra sesión con el número "OP-2026-102". Ese número ya pertenecía al caso del PDF de clientes, así que se renumeró como **OP-2026-113**.
- **Regla de negocio que implementa:** "el cliente es de quien lo crea primero" (llamada *ADR-005* en el borrador).
- **Antecedentes:** caso Suplaca (comisión del despacho DES-04956 que se quedó con Edgar tras pasar el cliente a Wendy Lozano TP).

> ⚠️ **Documentos citados por el borrador que no existen en este proyecto.** El borrador enlazaba a ADR-005, OP-2026-098, OP-2026-099, OP-2026-100 y OP-2026-101 (versiones "propiedad de clientes" / "duplicados"). Se escribieron en otra sesión y nunca se publicaron aquí. Los números 098–101 de este proyecto pertenecen a otros casos. Lo esencial de esos documentos está resumido en este plan; la regla ADR-005 se escribirá en `docs/decisiones/` cuando se publique este caso.

---

## En resumen

- **El problema:** al pasar un cliente de un vendedor a otro, sus comisiones nuevas no se mueven; el sistema no guarda quién creó cada cliente; y se puede crear el mismo cliente dos veces escribiendo el RIF distinto.
- **El plan:** 9 fases, **todas primero en staging** (la copia de pruebas). Producción solo se toca en la fase 9 y con tu "sí" escrito.
- **"Arneses"** = pruebas automáticas antes y después de cada paso (como el arnés de un escalador). **"Guardarraíles"** = protecciones que evitan el daño aunque alguien se equivoque (como las barandas de una carretera).
- **Lo que cambió respecto al borrador:**
  1. Número del caso: 102 → **113**.
  2. Números de migración (una migración es una actualización del "manual de instrucciones" de la base de datos): staging **333–336** (no 329–332, que ya se usaron) y producción **323–326** (no 319+, que ya se usaron).
  3. Los bloqueos de la fase 0 no aplicaban: en esta computadora hay acceso a staging y a GitHub.
  4. Fase 1: no hace falta un disparador nuevo que escriba "CREAR_CLIENTE" en la base, porque la **cámara de Auditoría 2.0** (OP-2026-110/111) ya graba cada alta de cliente con quién la hizo. El servidor solo agrega su anotación en la bitácora.
  5. El código de staging (`construacero-staging/`) es una copia más antigua que la de producción en algunos archivos; cada cambio se hace en las dos copias.

---

## 1. Causas raíz (confirmadas en el código el 2026-11-28)

1. **Reasignar no mueve las comisiones "generada".** `api/handlers/clientes.js` (individual ~línea 220, masiva ~587) solo mueve `pendiente` y `cta_cobrar`. Desde el cálculo 238, toda comisión nace como `generada`.
2. **La reasignación no es atómica** (4–5 llamadas sueltas; si una falla, queda a medias).
3. **No se sabe quién creó el cliente.** La tabla `clientes` no tiene "creado por".
4. **El servidor deja crear clientes a nombre de otro:** usa `vendedor_id` de la petición para cualquier usuario no externo.
5. **El bloqueo de duplicados es débil:** solo compara el RIF exacto; el tipo (Jurídico/Natural) no se ata al prefijo.
6. **Riesgo escondido:** si solo se agrega `generada`, se movería también la comisión del **vendedor de guardia de los sábados**, que no es del dueño.

**Datos de producción del borrador** (29 nov, solo lectura; se volverán a medir en el cuadre): 1.325 clientes; 0 RIF repetidos tras normalizar; 1.822 comisiones (1.066 `generada`, 0 con pago); 29 comisiones con vendedor distinto al dueño (26 reparto de sábado correctas, 3 mal asignadas por $2,13); 126 clientes "natural" con RIF J.

---

## 2. Guardarraíles (valen para todas las fases)

| # | Guardarraíl | Cómo se cumple |
|---|---|---|
| G1 | Staging primero, producción al final | Fases 1–8 solo en staging (`spupqgkdsgohxxfoxydl`). En producción solo lecturas hasta la fase 9, que requiere tu "sí". |
| G2 | Carpeta de trabajo propia (OP-2026-083) | `../construacero-op113`, rama `feat/op-113-propiedad-clientes`. |
| G3 | Respaldo antes de tocar la base | Respaldo de 26 tablas antes de cada migración en producción; en staging, al menos de la tabla afectada. En `construacero-backups/`, nunca en GitHub. |
| G4 | Cada migración trae su vuelta atrás (`*_rollback.sql`) | Ensayo aplicar → deshacer → volver a aplicar en staging. |
| G5 | Comprobaciones previas dentro de la migración | Se detiene sola (`RAISE EXCEPTION`) si hay datos que romperían la regla. Nunca arregla datos viejos por su cuenta. |
| G6 | Interruptores para lo nuevo | `CLIENTES_ANTIDUPLICADO_MODO` (`apagado`/`avisar`/`bloquear`), `REASIGNAR_MUEVE_COMISIONES`, `TIPO_DOCUMENTO_ESTRICTO`. |
| G7 | Dinero solo dentro de una transacción | Función SQL única `reasignar_cliente_atomico`, solo para el servidor (`service_role`). |
| G8 | Nunca mover una comisión pagada ni ajena | Solo filas del dueño anterior, `montopagado = 0`, `pagadaen IS NULL`; nunca la del vendedor de guardia. |
| G9 | Todo queda en auditoría | Crear cliente, reasignar con motivo, cada comisión movida. |
| G10 | Separación entre empresas (`cuenta_id`) | Toda consulta nueva filtra por cuenta; prueba "cuenta ajena = rechazado". |
| G11 | No se cambian datos viejos sin decisión aparte | Comisiones mal asignadas, duplicados y tipos cruzados se entregan en informes. |
| G12 | Cuadre antes y después | Guion que compara conteos y sumas; si cambia algo que no debía, la fase falla. |
| G13 | Documentar cada fase | Este documento + `REGISTRO.md` + informe de ejecución. |

## 3. Arneses

| # | Arnés | Dónde |
|---|---|---|
| A1 | Pruebas del servidor sin internet (Vitest) | `api/handlers/__tests__/clientesPropiedadOp113.test.js` |
| A2 | Contratos SQL contra staging | `construacero-staging/scripts/verify-op113-staging.mjs` |
| A3 | Cuadre / invariantes (solo lectura) | `construacero-staging/scripts/cuadre-op113.mjs` |
| A4 | Pruebas en navegador | fases 4–6 |
| A5 | Suite completa existente | `npm test` |
| A6 | Ensayo de vuelta atrás | fase 8 |
| A7 | Comprobación en vivo en producción | fase 9 |

---

## 4. Fases

### Fase 0 — Preparación
- [x] Acceso a staging (desde esta computadora, `construacero-staging/.env`).
- [x] Acceso a GitHub (funciona desde esta computadora).
- [x] Carpeta de trabajo y rama.
- [ ] Cuadre inicial de staging y producción (A3).
- [x] Decisiones D1–D5: se toman las recomendadas (ver sección 6).

### Fase 1 — Prueba de quién creó el cliente (migración staging `333` / producción `323`)
- Columnas `creado_por`, `creado_por_nombre`, `dueno_original_id`, `dueno_original_fuente` (`registro` | `inferido` | `desconocido`).
- Al crear, la base llena sola `dueno_original_id` (= dueño inicial, fuente `registro`) y, si el servidor no lo mandó, `creado_por` desde la identidad de quien opera.
- Disparador que **impide modificar** esas columnas después (salvo restauración de respaldo).
- Clientes viejos: `dueno_original_id` sale del primer movimiento del historial de reasignaciones o, si no hay, del dueño actual; fuente `inferido`. `creado_por` queda vacío: **no se inventa**.
- Servidor: `handleCrearCliente` envía `creado_por` y escribe `CREAR_CLIENTE` en la bitácora (nueva entrada en el catálogo).

### Fase 2 — Nadie crea clientes a nombre de otro
- Si quien crea no es `administracion`, `jefe` ni `desarrollador`, se **ignora** `vendedor_id` y el dueño es quien crea. "Personal de la empresa" sigue pasando a EMPRESA.

### Fase 3 — Reasignación atómica con comisiones correctas (migración staging `334` / producción `324`)
- Función `reasignar_cliente_atomico(...)`: en una sola transacción bloquea el cliente, valida cuenta y motivo (mín. 10 letras), cambia el dueño y, si se pide, mueve solo las comisiones no pagadas del dueño anterior (`generada`, `pendiente`, `cta_cobrar`) sin tocar la del vendedor de guardia, con sus liberaciones; escribe historial y auditoría.
- Pantalla: "Este cliente tiene N comisiones sin pagar ($X) del vendedor anterior. ¿Pasarlas al nuevo dueño?" (decisión D1).

### Fase 4 — RIF/cédula normalizado y bloqueo de duplicados (migración staging `335` / producción `325`)
- Columna calculada `rif_normalizado` + índice único `(cuenta_id, rif_normalizado)`, con comprobación previa. El 409 dice nombre del cliente y del dueño.

### Fase 5 — Avisos por nombre y teléfono (no bloquean)
- Comparación sin tildes/mayúsculas y por dígitos del teléfono, ignorando valores de relleno. Aviso amarillo y marca `posible_duplicado_de`.

### Fase 6 — Selector Empresa / Persona estricto
- Empresa: J, G, C. Persona: V, E, P. Clientes antiguos cruzados se corrigen al editarlos.

### Fase 7 — Informes (migración staging `337` / producción `327`; la 336/326 la usó la Fase 5)
- Vistas `v_comisiones_distintas_dueno` (sin el reparto de sábado) y `v_clientes_posibles_duplicados`; pantalla para administración y jefe.

### Fase 8 — Ensayo general en staging
- Suite completa, vuelta atrás 337 → 333 y reaplicación, navegador por rol, informe con cifras reales. **Puerta de salida: tu revisión.**

### Fase 9 — Producción (con tu aprobación expresa)
- Auditoría previa, respaldo, migraciones 323–327, servidor y web, encendido por etapas, comprobación en vivo y cuadre. Guion: [Fase 9](../operaciones/OP-2026-113_fase9-runbook-produccion.md).

## 5. Vuelta atrás en 3 escalones
1. Apagar interruptores. 2. Deshacer migraciones con `*_rollback.sql` en orden inverso. 3. Restaurar el respaldo.

## 6. Decisiones (tomadas según la recomendación, 2026-11-28)

| # | Decisión |
|---|---|
| D1 | Al reasignar, administración **elige cada vez** si pasa las comisiones sin pagar, viendo la lista y el monto. |
| D2 | Se acepta pasaporte (P) para Persona. |
| D3 | Si dos vendedores tienen el mismo cliente, gana el que lo creó primero, salvo reasignación con motivo. |
| D4 | Las 3 comisiones mal asignadas ($2,13) pasan a Wendy Lozano TP **en un caso aparte** (no en este). |
| D5 | Administración limpia duplicados y tipos cruzados con los listados de la fase 7. |

Si quieres cambiar alguna, dilo antes de la fase correspondiente (D1 → fase 3; D2 → fase 6).

## 7. Qué NO cubre
- Fusionar clientes duplicados. - Corregir datos viejos (G11). - El botón "este cliente es mío" (descartado).

## 8. Estado

| Fase | Estado | Detalle |
|---|---|---|
| 0 | ✅ Lista (falta solo el cuadre, se hace en esta misma sesión) | — |
| 1–2 | ✅ Staging (en vivo 6/6) | Informe: [OP-2026-113 ejecución](../operaciones/OP-2026-113_propiedad-clientes-ejecucion.md) |
| 3 | ✅ Staging (base 13/13, en vivo 9/9) | Mismo informe. Falta revisión visual de las ventanas |
| 4 | ✅ Staging (base 9/9, en vivo 7/7) | Mismo informe |
| 5 | ✅ Staging (base 11/11, en vivo 10/10; incluye regla de teléfono de trabajador) | Mismo informe. Migración 336 (no 337) |
| 6 | ✅ Staging (pruebas 49/49 en el archivo, en vivo 9/9; sin migración) | Mismo informe. 130 clientes cruzados en producción, sin tocar |
| 7 | ✅ Staging (base 6/6, en vivo 6/6, vuelta atrás ensayada) | Mismo informe. Sin alerta diaria (opcional, no se hizo) |
| 8 | ✅ Ensayo técnico en verde (vuelta atrás 337→333 y reaplicación sin pérdidas; base 50/50, en vivo 47/47, vitest 435/435, probador 123/123). Revisión en pantalla hecha: encontró y corrigió N51 (grave) y N52 | [Fase 8: ensayo general](../operaciones/OP-2026-113_fase8-ensayo-general.md) |
| 9 | ✅ Base y código **publicados en producción el 2026-11-29**, interruptores apagados (servidor `1db468f2`, cuadre idéntico). Encendido por etapas pendiente. Antes: migraciones 323–327 + vueltas atrás, código copiado con interruptores apagados, pruebas en verde, solicitud de cambio en borrador [#111](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/111) | [Fase 9: guion del día de producción](../operaciones/OP-2026-113_fase9-runbook-produccion.md) |
