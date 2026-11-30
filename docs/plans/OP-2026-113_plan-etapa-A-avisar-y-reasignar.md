# OP-2026-113 — Plan de la Etapa A: avisos "avisar" y reasignación con comisiones (producción)

**Fecha:** 2026-11-30 · **Caso:** OP-2026-113 · **Plan general:** [plan](OP-2026-113_plan-propiedad-clientes-staging.md) · **Guion del día de producción:** [Fase 9](../operaciones/OP-2026-113_fase9-runbook-produccion.md)
**Estado:** ✅ **Encendida en producción el 2026-11-30 a las 12:25 a. m.** con el "sí" escrito del dueño ("hazlo ya"), de madrugada por decisión suya (el plan recomendaba horario de trabajo). Ver bitácora al final.

## En resumen

- **Qué se enciende:** dos de los tres interruptores que llegaron apagados el 29/11:
  1. **Avisos de cliente parecido en modo "avisar"**: al crear un cliente que se parece a otro (mismo nombre, mismo teléfono real o mismo documento), sale un **aviso amarillo**. **No impide guardar.** Si se guarda igual, el cliente queda marcado para revisión.
  2. **Reasignación con comisiones**: al pasar un cliente de un vendedor a otro, el sistema pide un **motivo** y pregunta si se pasan al nuevo dueño las **comisiones todavía sin pagar** del vendedor anterior. Administración elige cada vez ("Sí, pasarlas" / "No, se quedan").
- **Qué NO se enciende todavía:** el tipo de documento estricto (Etapa B) y el modo "bloquear" (Etapa C).
- **Cuánto tarda:** unos 20 minutos de trabajo + vigilar 3 días.
- **Cómo se deshace:** volviendo a apagar los dos interruptores (unos 3 minutos). Lo único que **no** se deshace solo son las comisiones que ya se hayan pasado; se devuelven reasignando otra vez (ver sección 6).

## 1. Qué cambia para cada persona

| Persona | Qué notará |
|---|---|
| **Vendedores** | Al crear un cliente parecido a otro, un aviso amarillo: *"Se parece a [cliente] — de [vendedor] (mismo nombre / mismo teléfono / mismo documento)"*, con dos botones: **Revisar** o **Crear de todos modos**. Nada más cambia para ellos (no pueden reasignar) |
| **Administración y jefe** | Lo mismo al crear clientes. Al **reasignar un cliente**: campo **Motivo** obligatorio (mínimo 10 letras) y, si hay comisiones sin pagar del vendedor anterior, la pregunta *"Este cliente tiene N comisión(es) sin pagar ($X) del vendedor actual. ¿Pasarlas al nuevo dueño?"*. Igual en la **reasignación masiva** (pantalla Usuarios) |
| **Desarrollador** | La ventana **Revisión** empezará a mostrar, además de lo que ya muestra, los clientes **marcados** al crearse como posible duplicado |
| **Supervisores** | Nada: ya no pueden reasignar (regla de producción) |

**Reglas que no cambian nunca (aunque se elija "Sí, pasarlas"):**
- Una comisión **ya pagada** (aunque sea parcialmente) **no se mueve**.
- La comisión del **vendedor de guardia del sábado** no se mueve.
- Si el nuevo dueño ya tiene comisión en ese mismo despacho, esa no se mueve.
- El **total de dinero en comisiones no cambia**: solo cambia de quién es la comisión pendiente.
- Todo o nada: si algo falla a mitad, no queda nada a medias.
- Queda en Auditoría quién reasignó, el motivo y cada comisión que pasó (y las que no, con su razón).

## 2. Antes de encender (requisitos)

| # | Requisito | Cómo |
|---|---|---|
| R1 | "Sí" escrito del dueño | En el chat |
| R2 | Día y hora de trabajo con administración presente | Recomendado: un día de semana por la mañana, **no** sábado (por las comisiones de guardia) |
| R3 | **Avisar al equipo** antes (texto en la sección 7) | El dueño lo envía por su canal habitual |
| R4 | Desactivar los 2 clientes de prueba "Prueba" (V999.999.999 y V999.999.998) que siguen activos | El dueño, desde Clientes |
| R5 | Foto de cifras de antes (Claude, solo lectura) | Misma consulta del cuadre de la Fase 9 |

**Punto de partida del auditor de saldos (2:00 a. m.):** ya venía en rojo **antes** de este caso por 4 hallazgos viejos documentados el 2026-10-26 en [seguimiento-avisos-nocturnos-20261026.md](../operaciones/seguimiento-avisos-nocturnos-20261026.md): 3 comisiones con centavos o liberación que no cuadran (#2121, #4020, #4179) y 1 despacho anulado con comisión viva (#1898, $170,64). **Decisión del dueño (2026-11-30): esos 4 casos se ignoran; son de hace mucho tiempo y la empresa los da por vencidos. No se corrigen.** Para esta etapa la regla es: **desde el 30/11 el auditor los ignora solo ([OP-2026-118](../operaciones/OP-2026-118_auditor-ignora-4-comisiones-vencidas.md)) y debe salir en verde; si sale en rojo, es algo nuevo.**

## 3. Cómo se enciende (pasos)

1. **Foto de antes** (Claude, solo lectura): clientes, comisiones, **suma total de comisiones**, comisiones sin pagar, reasignaciones.
2. **Cambio** en `wrangler.toml` (Claude), en una solicitud de cambio pequeña:
   - `REASIGNAR_MUEVE_COMISIONES = "true"`
   - `CLIENTES_ANTIDUPLICADO_MODO = "avisar"`
   - `TIPO_DOCUMENTO_ESTRICTO` **se queda en `"false"`**
3. **Fusionar** (con el "sí"): se publica solo el servidor (unos 2 minutos). Claude anota la versión nueva y confirma en el registro de publicación que los valores quedaron `true` / `avisar` / `false`. Versión actual (para volver atrás): **`1f54393c-d4cc-4f0b-97cb-fa114398f61b`**.
4. No hace falta cambiar la base de datos (ya tiene todo desde el 29/11) ni la página.

## 4. Comprobación en vivo (el mismo día, unos 10 minutos)

El dueño hace los pasos en pantalla (Claude no entra con usuario y contraseña); Claude revisa la base después de cada uno.

| # | Qué hace el dueño | Qué debe ver | Qué revisa Claude en la base |
|---|---|---|---|
| V1 | Crear un cliente nombre **"Prueba"**, cédula **V-99999997** | Aviso amarillo *"Se parece a Prueba — de enzo patti (mismo nombre)"* con **Revisar / Crear de todos modos** | — |
| V2 | Pulsar **Crear de todos modos** | Se guarda | El cliente nuevo queda **marcado** como posible duplicado y aparece en Revisión |
| V3 | Reasignar ese cliente de prueba a otro vendedor | Pide **motivo**; el botón no se activa hasta escribirlo. No pregunta por comisiones (no tiene) | Historial de reasignación con el motivo; anotación "REASIGNAR_CLIENTE" en Auditoría |
| V4 | Desactivar los clientes de prueba | — | Los "Prueba" quedan inactivos |
| V5 | **Primera reasignación real con comisiones** (solo cuando haga falta de verdad, con administración) | La pregunta con el número de comisiones y el monto | Las comisiones elegidas cambiaron de vendedor, **la suma total de comisiones es la misma**, ninguna pagada se movió, todo anotado en Auditoría |

No se hará una reasignación "de prueba" con comisiones reales: moverían dinero de verdad entre vendedores. V5 se revisa la primera vez que administración la necesite.

## 5. Vigilancia (días 1 a 3)

| Qué | Quién | Cuándo | Bien si… |
|---|---|---|---|
| Suma total de comisiones | Claude (solo lectura) | Cada mañana | Igual a la foto + las comisiones nuevas del día (nunca cambia por reasignar) |
| Auditor de las 2:00 a. m. | Claude | Cada mañana | **En verde** (los 4 viejos ya se ignoran solos) |
| Avisos amarillos y marcados | Desarrollador (ventana Revisión) | Día 2 y día 3 | Los marcados son parecidos reales, no ruido. Si un teléfono genérico salta mucho, se agrega a la lista de "relleno" |
| Quejas del equipo | Dueño | Días 1–3 | Sin quejas de que el aviso estorbe. **Si 3–5 días van bien → se puede pasar a la Etapa C ("bloquear")** |

## 6. Vuelta atrás

1. **Apagar** (unos 3 minutos): solicitud de cambio pequeña con `REASIGNAR_MUEVE_COMISIONES = "false"` y `CLIENTES_ANTIDUPLICADO_MODO = "apagado"`. Si urge, volver a la versión del servidor `1f54393c` desde el panel de Cloudflare (instantáneo) y después la solicitud.
2. Con eso, los avisos desaparecen y reasignar vuelve a funcionar como antes del 29/11 (sin motivo ni pregunta de comisiones).
3. **Lo que no se deshace solo:**
   - Las **comisiones ya pasadas** a otro vendedor siguen con el nuevo dueño. Si hay que devolverlas, se reasigna el cliente de vuelta eligiendo "Sí, pasarlas" **antes** de apagar (o, ya apagado, con un arreglo manual con respaldo y documentado). Cada movimiento está en Auditoría con su lista exacta de comisiones.
   - Las **marcas de posible duplicado** se quedan (no molestan: solo se ven en Revisión).
4. La base **no** se toca en esta vuelta atrás.

## 7. Mensaje sugerido para avisar al equipo (R3)

> Hola equipo. Desde [día] el sistema trae dos novedades:
> 1. **Al crear un cliente**, si se parece a uno que ya existe (mismo nombre, teléfono o cédula/RIF), saldrá un aviso amarillo diciendo a cuál se parece y de qué vendedor es. Revísenlo antes de crear uno repetido. Si de verdad es otro cliente, pueden pulsar "Crear de todos modos".
> 2. **Administración:** al pasar un cliente de un vendedor a otro, ahora hay que escribir el **motivo**, y el sistema preguntará si las comisiones **todavía no pagadas** de ese cliente pasan al nuevo vendedor. Las comisiones ya pagadas nunca se mueven.
> Cualquier duda o aviso raro, avísenme.

## 8. Impacto en probadores automáticos (regla OP-2026-105)

| Probador | ¿Afectado? | Por qué |
|---|---|---|
| Auditor de saldos y comisiones (producción, 2:00 a. m.) | No debería cambiar | Pasar una comisión de vendedor no cambia montos ni crea duplicados. Ya está en rojo por 4 hallazgos viejos que el dueño decidió ignorar (sección 2); vigilar que no aparezca ninguno nuevo |
| Verificador diario y probador nocturno (staging) | No | Staging ya tiene ambos interruptores encendidos desde las Fases 3 y 5 (paso 60 "Reasignar cliente" en verde) |
| Pruebas automáticas (`vitest`) | No | Ya cubren los dos modos; no cambia código |
| Avisos programados del servidor | No | Solo se tocan dos valores de `wrangler.toml` |

## 9. Después

- Anotar en el [guion de la Fase 9](../operaciones/OP-2026-113_fase9-runbook-produccion.md) (bitácora) y en `REGISTRO.md`: fecha, solicitud de cambio, versión del servidor, resultado de V1–V4 y de la vigilancia.
- Etapa B (tipo de documento estricto): avisar antes que **130 clientes** con tipo cruzado pedirán corrección al editarlos.
- Etapa C ("bloquear"): tras 3–5 días sin quejas en "avisar".

## Bitácora de la Etapa A

| Hora (Venezuela) | Paso | Resultado |
|---|---|---|
| 12:22 a. m. (30/11) | Foto de antes | 1.326 clientes, 1.845 comisiones, suma $24.603,71, 1.845 sin pagar, 54 reasignaciones, 0 marcados, huella de comisiones `efa55fd7…` |
| 12:25 a. m. | Encendido | PR [#117](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/117), unión `dcdf7006`. Servidor **`eb10a160-25fd-4259-a5aa-eee3bd27a812`** (anterior: `1f54393c`). Registro de publicación: `REASIGNAR_MUEVE_COMISIONES="true"`, `CLIENTES_ANTIDUPLICADO_MODO="avisar"`, `TIPO_DOCUMENTO_ESTRICTO="false"` |
| 12:25 a. m. | Comprobación del dueño ("todo bien") | Creó "Pruebas" (V999.999.998). **No salió aviso, y era lo correcto**: "Pruebas" ≠ "Prueba" para el sistema, las cédulas no coinciden y el teléfono +584120000000 es de relleno. Se guardó sin marca. Los 3 clientes de prueba se **borraron** (sin ventas; quedan en la cámara de Auditoría) |
| 12:27 a. m. | Revisión en la base | Comisiones 1.845, suma $24.603,71, huella `efa55fd7…` y 54 reasignaciones: **sin cambios** |
| — | R4 (clientes de prueba) | ✅ Resuelto (borrados) |
| 12:32 a. m. | Aviso amarillo (V1) | ✅ **Comprobado en producción.** El dueño escribió "Fray Luna" en Nuevo cliente: salió *"Revisa antes de guardar: Se parece a Fray Luna — de Josué Marciales (mismo nombre)"* con **Revisar / Crear de todos modos** (captura del dueño). El servidor respondió la consulta de parecidos (200) y no se guardó ningún cliente; suma de comisiones sin cambios ($24.603,71) |
| — | "Crear de todos modos" marca el cliente (V2) y reasignación con motivo (V3) | ⏳ No probados en producción (sí en staging). V3 se revisa en la base la primera vez que administración reasigne un cliente de verdad |
| — | R3 (avisar al equipo) | ⏳ Pendiente del dueño |
