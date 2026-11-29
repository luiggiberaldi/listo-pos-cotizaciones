# OP-2026-115 — Actualización Masiva: ver todos los productos, no solo 150

**Fecha:** 2026-11-28 · **Antes numerado OP-2026-113** (renumerado el 2026-11-29: ese número lo usa el caso "Propiedad del cliente"; ver [OP-2026-116](OP-2026-116_reparacion-git-carpeta-principal.md)) · **Tipo:** mejora de pantalla · **Estado:** **publicado en producción el 2026-11-29** (#103, unión `ff3b9823`)

## En resumen

- En la ventana **Actualización Masiva → Elegir productos**, la lista se cortaba en 150 productos (de 485) y pedía usar el buscador.
- Ahora la lista **carga 150 más cada vez que bajas** hasta el final, y hay un botón **"Ver todos"** para mostrarlos de una vez.
- La ventana sigue abriendo igual de rápido, porque al principio solo dibuja los primeros 150 (como antes). Nada cambia en cómo se calculan o guardan los precios.

## Qué se cambió

Archivo: `src/components/inventario/ModalBatchPrice.jsx` (y su copia `construacero-staging/...`, que siempre se actualiza igual).

- Antes: un tope fijo de 150 filas (`MAX_FILAS`).
- Ahora: se dibujan "tandas" de 150 (`TANDA_FILAS`). Al llegar cerca del final de la lista se agrega la siguiente tanda.
- Al escribir en el buscador o cambiar la categoría, la lista vuelve a la primera tanda.
- El aviso de abajo ahora dice "Se muestran X de Y. Baja para ver más." y trae el botón **Ver todos**. Cuando ya se ven todos, el aviso desaparece.
- El botón "Seleccionar los N que se ven" sigue marcando **todos** los que coinciden con el filtro (igual que antes), no solo los dibujados.

Analogía: es como un catálogo que te va pasando las páginas mientras lees, en vez de imprimirte el libro entero antes de empezar.

## Cómo se verificó

Página de ensayo local con la ventana real y 485 productos de ejemplo (sin tocar staging ni producción):

| Prueba | Resultado |
|---|---|
| Al abrir "Elegir productos" | 150 filas, aviso "Se muestran 150 de 485" |
| Bajar hasta el final, 3 veces | 300 → 450 → 485 filas; el aviso desaparece |
| Buscar "PRODUCTO 1" y luego borrar | 100 coincidencias; al borrar vuelve a 150 |
| Botón "Ver todos" | 485 filas en ~0,3 s (modo desarrollo, que es más lento que el real) |
| Marcar los 485 y escribir 10 % | 485 precios nuevos en verde, ~0,4 s en modo desarrollo |

Además: la app se arma sin errores (`vite build`) y la revisión de estilo no da errores nuevos.

**Pendiente / no verificado:** no se probó con sesión iniciada en staging ni producción (la prueba fue con la ventana aislada y datos inventados). Con todos los productos a la vista y todos marcados, cada tecla del porcentaje redibuja la lista completa; en el equipo de prueba tarda menos de medio segundo, así que no se consideró necesario optimizar más.

## Probadores automáticos (regla OP-2026-105)

No afecta a ninguno: el cambio es solo visual en la lista de la ventana. No toca precios, ventas, inventario, comisiones, CxC, PDFs, permisos ni el servidor. No hay pruebas automáticas que lean el texto "Se muestran 150".

## Publicación

- Rama: `feat/op-113-lista-masiva-completa`
- Solicitud de cambio: [#103](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/103) · commit `12c96014`
- Unida a `main` el 2026-11-29 → `ff3b9823`.
- Servidor (Cloudflare): "Deploy Worker a Cloudflare" `#46314928186` en verde (este cambio no toca el servidor).
- Sitio (Vercel producción): en verde. El archivo publicado de Inventario contiene "Baja para ver más" y "Ver todos", y ya no contiene "Escribe en el buscador para acotar".
- No verificado en producción con sesión iniciada (se comprobó por el archivo publicado).
