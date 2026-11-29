# OP-2026-117 — Revisión de todas las carpetas de construacero y trabajo sin subir

**Fecha:** 2026-11-29 · **Pedido por:** el dueño ("revisa todo lo que falte por guardar, aunque no sea tuyo, para subir todo y verificar todas las carpetas de construacero del escritorio") · **Estado:** ✅ Revisión hecha; lo pendiente se subió (ver tabla).

## En resumen

- Se revisaron **12 carpetas** del escritorio y **todas las ramas locales** de la carpeta principal.
- **Hallazgo principal:** los documentos de **OP-2026-098, 099 y 100** se escribieron el 26-nov en sus carpetas de trabajo, pero **nunca llegaron a GitHub ni a `main`**. El registro saltaba de 097 a 101, aunque el 101 cita a 098 y 100, y el **099 documenta un ajuste que sí se aplicó en producción** (abono de $380 USDT de TecnoHierro). Se publican ahora en una sola solicitud de cambio, solo documentos.
- **La rama del caso OP-2026-113** (propiedad del cliente, Fases 0–8 en staging) se subió a GitHub como copia de seguridad. Su paso a producción lo prepara otra sesión, con solicitud de cambio en borrador.
- Lo demás **no hacía falta subirlo**: ya estaba en `main`, era un respaldo local marcado "NO subir" o eran carpetas viejas vacías.
- No se encontraron llaves ni contraseñas en nada de lo que se sube.

## Detalle por carpeta

| Carpeta | Qué tenía | Qué se hizo |
|---|---|---|
| `construacero` (principal) | `main`, limpia y al día con GitHub | Nada |
| `construacero-op-098` | 1 commit sin subir: documento OP-2026-098 (auditoría CxC) | **Publicado** en la rama `docs/op-098-099-100-publicar` |
| `construacero-op-099` | 1 commit sin subir: documento OP-2026-099 + guion SQL ejecutado | **Publicado** en la misma rama |
| `construacero-op-100` | 1 commit sin subir: documento OP-2026-100 (auditoría de 19 PDF) | **Publicado** en la misma rama |
| `construacero-op113` | Rama `feat/op-113-propiedad-clientes`, 11 commits sin subir | **Subida a GitHub** (respaldo). Fase 9 en otra sesión |
| `construacero-work` | Rama vieja `fix/op-025-pdf-sin-recortes` (205 commits atrás) con 2 archivos de PDF de clientes sin guardar (10-nov) | **No se sube:** ese mismo arreglo (texto en varias líneas sin recortar) ya está en `main` por OP-2026-101/102. Carpeta candidata a borrar |
| `construacero-op-101`, `-op-103`, `-op-104`, `-op-108`, `-op087` | Ya no son carpetas de git: solo quedan librerías instaladas (`node_modules`), **0 archivos de trabajo** | Nada que subir. Candidatas a borrar |
| `construacero-backups` | Respaldos de base de datos | Nunca van a GitHub (regla) |
| `construacero.rar` | Archivo comprimido | No se tocó |

## Ramas locales sin subir (carpeta principal)

| Rama | Conclusión |
|---|---|
| `docs/op-060-pagos-corregidos` | Ya está en `main` (documentos idénticos y fila en el registro). Nada que subir |
| `wip/op-075-inventario-staging` | Obsoleta: OP-2026-075 ya se publicó con otros números de migración (312–315). Nada que subir |
| `respaldo/carpeta-principal-2026-11-25` | Respaldo local de OP-2026-083 marcado expresamente **"NO subir"**. Se respeta |
| `docs/op-098…`, `docs/op-099…`, `docs/op-100…` | Publicadas juntas (arriba) |
| `feat/op-113-propiedad-clientes` | Subida (arriba) |

## Pendiente

- **Fusionar** la solicitud de cambio de los documentos 098–100 (solo documentos, no cambia el sistema).
- **Borrar** las carpetas viejas (`construacero-work` y las 5 que solo tienen librerías). Necesita tu aprobación: borrar es definitivo.
- La Fase 9 de OP-2026-113 (producción) sigue en su propia sesión y necesita tu "sí" escrito.
