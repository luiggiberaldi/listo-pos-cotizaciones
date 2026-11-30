# OP-2026-118 — El auditor nocturno deja de avisar por 4 comisiones viejas dadas por vencidas

**Fecha:** 2026-11-30 · **Relacionado:** [OP-2026-113 plan de la Etapa A](../plans/OP-2026-113_plan-etapa-A-avisar-y-reasignar.md) · [seguimiento del 2026-10-26](seguimiento-avisos-nocturnos-20261026.md)
**Estado:** ✅ Publicado (ver número de solicitud y commit en [REGISTRO.md](REGISTRO.md)).

## En resumen

- El **auditor de saldos y comisiones** (revisa producción cada noche a las 2:00 a. m., solo leyendo) salía **en rojo todas las noches** por 4 comisiones viejas que nunca se corrigieron.
- El dueño decidió (2026-11-30) que **esos 4 casos se dan por vencidos** y no se corrigen.
- Ahora el auditor **los ignora** y vuelve a salir en verde. Así, si aparece un problema **nuevo**, se nota de inmediato en lugar de perderse entre los avisos de siempre.
- No se cambió ningún dato ni se tocó la base de datos.

## Los 4 casos ignorados

| Comisión | Despacho | Problema | Total |
|---|---|---|---|
| `989ac5e7…` | #4179 | Descuadre de centavos entre partes y total | $16,67 |
| `caa27157…` | #4020 | Descuadre de centavos entre partes y total | $0,53 |
| `e29648d0…` | #2121 | Lo "liberado" ($5,27) supera el total | $4,33 |
| `b245cc04…` | #1898 (anulado) | Comisión viva en un despacho anulado | $170,64 |

## Cómo funciona el cambio

- En `scripts/auditor-saldos-main.mjs`, después de leer los resultados, se quitan esas 4 comisiones **por su número interno**.
- **Seguro:** solo se ignoran mientras sigan con el **mismo total**. Si alguna cambia, el auditor vuelve a avisar por ella.
- Cada noche escribe una línea visible: *"4 caso(s) viejo(s) de comisiones ignorados (la empresa los da por vencidos…)"*, también en el resumen de GitHub.
- Las consultas del auditor no cambiaron: cualquier otra comisión con problemas sigue haciéndolo fallar.

## Prueba

Corrido a mano contra producción (solo lectura) el 2026-11-30: saldos 0 divergentes, los 4 casos listados como ignorados, **"Resultado: todo consistente"** (antes: FALLO).

## Impacto en probadores (regla OP-2026-105)

- **Auditor de saldos (producción, 2:00 a. m.):** cambia a propósito; desde esta noche debería salir en verde. Si sale en rojo, es un problema nuevo de verdad.
- Probadores de staging, pruebas automáticas y avisos programados: no afectados (solo se tocó el script del auditor).
