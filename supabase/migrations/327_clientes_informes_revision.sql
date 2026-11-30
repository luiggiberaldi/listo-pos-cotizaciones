-- ============================================================================
-- 327_clientes_informes_revision.sql   (PRODUCCIÓN — copia de la de staging 337_staging_clientes_informes_revision.sql, probada en las Fases 1–8)
-- Día de producción (OP-2026-113 Fase 9): NO aplicar sin el "sí" escrito del dueño. Orden 323 → 324 → 325 → 326 → 327,
-- después del respaldo. Guion: docs/operaciones/OP-2026-113_fase9-runbook-produccion.md
-- Verificado en producción (solo lectura, 2026-11-29): existen todas las tablas/columnas/disparadores que usa
-- (trg_clientes_updated, trg_auditoria_camara, registrar_cambio_auditoria, auditoria_catalogo) y ningún nombre nuevo está ocupado.
-- OP-2026-113 — Fase 7: listados de revisión para administración y jefe. SOLO LECTURA: no cambia datos.
--
-- Qué hace (tres "vistas" = consultas guardadas con nombre, como una hoja de cálculo que se arma sola):
--   1. v_comisiones_distintas_dueno: comisiones cuyo vendedor no es el dueño actual del cliente.
--      Excluye la comisión del vendedor de guardia del sábado (reparto designado), que es correcta.
--   2. v_clientes_posibles_duplicados: parejas de clientes de la misma empresa que se parecen por
--      documento, teléfono o nombre (mismas reglas que el aviso de la Fase 5) o que quedaron marcados
--      como "posible duplicado" al crearse.
--   3. v_clientes_datos_a_corregir: clientes con el tipo cruzado con la letra del documento (Fase 6)
--      o con el teléfono de un trabajador (regla del 2026-11-29).
--   Las tres llevan cuenta_id: el servidor siempre filtra por la empresa de quien consulta.
--   Solo el servidor puede leerlas (el navegador no).
-- Vuelta atrás: 327_clientes_informes_revision_rollback.sql
-- ============================================================================

BEGIN;

-- ── 1. Comisiones a nombre de alguien distinto al dueño ─────────────────────
CREATE VIEW public.v_comisiones_distintas_dueno WITH (security_invoker = true) AS
SELECT k.cuentaid                          AS cuenta_id,
       k.id                                AS comision_id,
       d.id                                AS despacho_id,
       d.numero                            AS despacho_numero,
       c.id                                AS cliente_id,
       c.nombre                            AS cliente_nombre,
       c.vendedor_id                       AS dueno_id,
       ud.nombre                           AS dueno_nombre,
       k.vendedorid                        AS vendedor_comision_id,
       uk.nombre                           AS vendedor_comision_nombre,
       k.estado,
       COALESCE(k.totalcomision, 0)        AS monto,
       (COALESCE(k.montopagado, 0) <> 0 OR k.pagadaen IS NOT NULL) AS tiene_pago,
       k.creadoen                          AS creado_en
  FROM public.comisiones k
  JOIN public.notas_despacho d ON d.id = k.despachoid AND d.cuenta_id = k.cuentaid
  JOIN public.clientes c       ON c.id = d.cliente_id AND c.cuenta_id = k.cuentaid
  LEFT JOIN public.usuarios ud ON ud.id = c.vendedor_id
  LEFT JOIN public.usuarios uk ON uk.id = k.vendedorid
 WHERE k.vendedorid IS DISTINCT FROM c.vendedor_id
   AND COALESCE(k.calculo_evidencia->>'split_designado_id', '') <> COALESCE(k.vendedorid::text, '');

COMMENT ON VIEW public.v_comisiones_distintas_dueno IS 'OP-2026-113: comisiones cuyo vendedor no es el dueño actual del cliente (sin el vendedor de guardia del sábado).';

-- ── 2. Posibles clientes duplicados (parejas) ───────────────────────────────
CREATE VIEW public.v_clientes_posibles_duplicados WITH (security_invoker = true) AS
WITH base AS MATERIALIZED (
  SELECT c.id, c.cuenta_id,
         public.op113_doc_letra(c.rif_cedula)  AS dl,
         public.op113_doc_numero(c.rif_cedula) AS dnum,
         public.op113_clave_nombre(c.nombre)   AS nkey,
         CASE WHEN t IS NULL OR t ~ '^(\d)\1+$' OR t ~ '0000000$' THEN NULL ELSE t END AS tkey,
         public.op113_normalizar_rif(c.rif_cedula) AS rnorm
    FROM public.clientes c
    CROSS JOIN LATERAL (SELECT public.op113_clave_telefono(c.telefono) AS t) x
   WHERE c.tipo_cliente IS DISTINCT FROM 'personal'
), trabajadores AS MATERIALIZED (   -- teléfonos de trabajadores: no cuentan como duplicado (se listan en la vista 3)
  SELECT c.cuenta_id, public.op113_clave_telefono(c.telefono) AS t FROM public.clientes c WHERE c.tipo_cliente = 'personal'
  UNION
  SELECT u.cuenta_id, public.op113_clave_telefono(u.telefono) FROM public.usuarios u WHERE u.activo
), limpio AS MATERIALIZED (
  SELECT b.id, b.cuenta_id, b.nkey,
         CASE WHEN b.tkey IS NULL
                OR EXISTS (SELECT 1 FROM trabajadores w WHERE w.cuenta_id = b.cuenta_id AND w.t = b.tkey)
                OR EXISTS (SELECT 1 FROM public.clientes_valores_relleno r
                            WHERE r.tipo = 'telefono' AND r.valor = b.tkey AND (r.cuenta_id IS NULL OR r.cuenta_id = b.cuenta_id))
              THEN NULL ELSE b.tkey END AS tkey,
         CASE WHEN length(b.dnum) >= 6 AND b.dl IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM public.clientes_valores_relleno r
                                WHERE r.tipo = 'documento' AND r.valor = b.rnorm AND (r.cuenta_id IS NULL OR r.cuenta_id = b.cuenta_id))
              THEN b.dl END AS dl,
         b.dnum,
         left(b.dnum, length(b.dnum) - 1) AS dnum_corto   -- el número sin el dígito verificador
    FROM base b
), parejas AS (
  -- documento: misma letra y mismo número, o uno es el otro con el dígito verificador de más (cédula vs RIF)
  -- (dos uniones por igualdad en vez de un "o": la base las resuelve mucho más rápido)
  SELECT a.id AS x, b.id AS y, 'documento' AS motivo FROM limpio a JOIN limpio b
    ON a.cuenta_id = b.cuenta_id AND a.dl = b.dl AND a.dnum = b.dnum AND a.id < b.id
  UNION ALL
  SELECT a.id, b.id, 'documento' FROM limpio a JOIN limpio b
    ON a.cuenta_id = b.cuenta_id AND a.dl = b.dl AND a.dnum = b.dnum_corto AND a.id <> b.id
  UNION ALL
  SELECT a.id, b.id, 'telefono' FROM limpio a JOIN limpio b
    ON a.cuenta_id = b.cuenta_id AND a.tkey = b.tkey AND a.id < b.id
  UNION ALL
  SELECT a.id, b.id, 'nombre' FROM limpio a JOIN limpio b
    ON a.cuenta_id = b.cuenta_id AND a.nkey = b.nkey AND a.id < b.id
  UNION ALL
  SELECT c.id, c.posible_duplicado_de, 'marcado' FROM public.clientes c WHERE c.posible_duplicado_de IS NOT NULL
), agrupadas AS (
  SELECT LEAST(x, y) AS a_id, GREATEST(x, y) AS b_id, array_agg(DISTINCT motivo ORDER BY motivo) AS motivos
    FROM parejas GROUP BY 1, 2
)
SELECT ca.cuenta_id,
       g.motivos,
       ('marcado' = ANY(g.motivos))  AS marcado,
       ca.id AS cliente_a_id, ca.nombre AS cliente_a_nombre, ca.rif_cedula AS cliente_a_rif, ca.telefono AS cliente_a_telefono,
       ua.nombre AS cliente_a_vendedor, ca.activo AS cliente_a_activo, ca.creado_en AS cliente_a_creado_en,
       cb.id AS cliente_b_id, cb.nombre AS cliente_b_nombre, cb.rif_cedula AS cliente_b_rif, cb.telefono AS cliente_b_telefono,
       ub.nombre AS cliente_b_vendedor, cb.activo AS cliente_b_activo, cb.creado_en AS cliente_b_creado_en
  FROM agrupadas g
  JOIN public.clientes ca ON ca.id = g.a_id
  JOIN public.clientes cb ON cb.id = g.b_id AND cb.cuenta_id = ca.cuenta_id
  LEFT JOIN public.usuarios ua ON ua.id = ca.vendedor_id
  LEFT JOIN public.usuarios ub ON ub.id = cb.vendedor_id;

COMMENT ON VIEW public.v_clientes_posibles_duplicados IS 'OP-2026-113: parejas de clientes parecidos (documento, teléfono, nombre) o marcados como posible duplicado.';

-- ── 3. Datos a corregir (tipo cruzado, teléfono de trabajador) ──────────────
CREATE VIEW public.v_clientes_datos_a_corregir WITH (security_invoker = true) AS
SELECT c.cuenta_id, c.id AS cliente_id, c.nombre AS cliente_nombre, c.rif_cedula, c.telefono, c.tipo_cliente,
       u.nombre AS vendedor_nombre, c.activo,
       'tipo_cruzado'::text AS problema,
       CASE WHEN c.tipo_cliente = 'natural'
            THEN 'Es "Natural (persona)" pero el documento empieza con ' || public.op113_doc_letra(c.rif_cedula) || ' (de empresa)'
            ELSE 'Es "Jurídico (empresa)" pero el documento empieza con ' || public.op113_doc_letra(c.rif_cedula) || ' (de persona)'
       END AS detalle
  FROM public.clientes c
  LEFT JOIN public.usuarios u ON u.id = c.vendedor_id
 WHERE (c.tipo_cliente = 'natural'  AND public.op113_doc_letra(c.rif_cedula) IN ('J', 'G', 'C'))
    OR (c.tipo_cliente = 'juridico' AND public.op113_doc_letra(c.rif_cedula) IN ('V', 'E', 'P'))
UNION ALL
SELECT c.cuenta_id, c.id, c.nombre, c.rif_cedula, c.telefono, c.tipo_cliente,
       u.nombre, c.activo,
       'telefono_trabajador',
       'Tiene el teléfono de un trabajador: ' || w.nombre
  FROM public.clientes c
  LEFT JOIN public.usuarios u ON u.id = c.vendedor_id
  CROSS JOIN LATERAL (
    SELECT p.nombre FROM public.clientes p
     WHERE p.cuenta_id = c.cuenta_id AND p.tipo_cliente = 'personal' AND p.id <> c.id
       AND public.op113_clave_telefono(p.telefono) = public.op113_clave_telefono(c.telefono)
    UNION ALL
    SELECT us.nombre FROM public.usuarios us
     WHERE us.cuenta_id = c.cuenta_id AND us.activo
       AND public.op113_clave_telefono(us.telefono) = public.op113_clave_telefono(c.telefono)
    LIMIT 1) w
 WHERE c.tipo_cliente IS DISTINCT FROM 'personal'
   AND public.op113_clave_telefono(c.telefono) IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public.clientes_valores_relleno r
                    WHERE r.tipo = 'telefono' AND r.valor = public.op113_clave_telefono(c.telefono)
                      AND (r.cuenta_id IS NULL OR r.cuenta_id = c.cuenta_id));

COMMENT ON VIEW public.v_clientes_datos_a_corregir IS 'OP-2026-113: clientes con tipo cruzado con la letra del documento o con el teléfono de un trabajador.';

-- ── Permisos: solo el servidor ──────────────────────────────────────────────
REVOKE ALL ON public.v_comisiones_distintas_dueno, public.v_clientes_posibles_duplicados, public.v_clientes_datos_a_corregir
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_comisiones_distintas_dueno, public.v_clientes_posibles_duplicados, public.v_clientes_datos_a_corregir
  TO service_role;

COMMIT;
