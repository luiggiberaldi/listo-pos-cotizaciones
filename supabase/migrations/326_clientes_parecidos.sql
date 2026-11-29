-- ============================================================================
-- 326_clientes_parecidos.sql   (PRODUCCIÓN — copia de la de staging 336_staging_clientes_parecidos.sql, probada en las Fases 1–8)
-- Día de producción (OP-2026-113 Fase 9): NO aplicar sin el "sí" escrito del dueño. Orden 323 → 324 → 325 → 326 → 327,
-- después del respaldo. Guion: docs/operaciones/OP-2026-113_fase9-runbook-produccion.md
-- Verificado en producción (solo lectura, 2026-11-29): existen todas las tablas/columnas/disparadores que usa
-- (trg_clientes_updated, trg_auditoria_camara, registrar_cambio_auditoria, auditoria_catalogo) y ningún nombre nuevo está ocupado.
-- OP-2026-113 — Fase 5: avisos de cliente parecido por nombre, teléfono y documento (NO bloquean por sí solos).
--
-- Qué hace:
--   1. Claves de comparación (funciones puras, sin extensiones nuevas):
--        op113_clave_nombre:   sin tildes ni mayúsculas, sin "C.A.", "S.A.", "de", "la"…, palabras en orden alfabético.
--        op113_clave_telefono: últimos 10 dígitos (+58 414… = 0414… = 414…).
--        op113_doc_letra / op113_doc_numero: letra y número del documento sin ceros a la izquierda.
--   2. Tabla clientes_valores_relleno: teléfonos y documentos "de relleno" que NO deben generar avisos
--      (editable; cuenta_id vacío = vale para todas las empresas). Con cámara de auditoría.
--      Además se ignoran solos los teléfonos de un solo dígito repetido o que terminan en 0000000.
--   3. Columna clientes.posible_duplicado_de: el servidor la marca cuando se crea un cliente parecido a otro,
--      para que administración lo revise (Fase 7).
--   4. Función buscar_clientes_parecidos(...): devuelve hasta N clientes parecidos con el motivo
--      (nombre / telefono / documento). Solo para el servidor.
-- Vuelta atrás: 326_clientes_parecidos_rollback.sql
-- ============================================================================

BEGIN;

-- ── 1. Claves de comparación ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.op113_clave_nombre(p TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT NULLIF(array_to_string(ARRAY(
           SELECT t FROM unnest(regexp_split_to_array(trim(regexp_replace(
                    translate(lower(COALESCE(p, '')), 'áéíóúüñàèìòùç', 'aeiouunaeiouc'), '[^a-z0-9]+', ' ', 'g')), ' ')) t
            WHERE t <> '' AND t NOT IN ('c','a','ca','s','sa','srl','rl','cia','compania','anonima','de','del','la','el','los','las','y')
            ORDER BY t), ' '), '')
$$;

CREATE OR REPLACE FUNCTION public.op113_clave_telefono(p TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN length(regexp_replace(COALESCE(p, ''), '\D', '', 'g')) >= 10
              THEN right(regexp_replace(p, '\D', '', 'g'), 10) END
$$;

CREATE OR REPLACE FUNCTION public.op113_doc_letra(p TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT NULLIF(upper(left(regexp_replace(COALESCE(p, ''), '[^A-Za-z]', '', 'g'), 1)), '')
$$;

CREATE OR REPLACE FUNCTION public.op113_doc_numero(p TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT NULLIF(ltrim(regexp_replace(COALESCE(p, ''), '\D', '', 'g'), '0'), '')
$$;

-- Lección N50: las usan funciones que corren con el papel de quien llama.
GRANT EXECUTE ON FUNCTION public.op113_clave_nombre(TEXT), public.op113_clave_telefono(TEXT),
                          public.op113_doc_letra(TEXT), public.op113_doc_numero(TEXT) TO PUBLIC;

-- ── 2. Valores de relleno (editable) ────────────────────────────────────────
CREATE TABLE public.clientes_valores_relleno (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cuenta_id  UUID,                                   -- NULL = todas las empresas
  tipo       TEXT NOT NULL CHECK (tipo IN ('telefono', 'documento')),
  valor      TEXT NOT NULL,                          -- ya normalizado (clave de teléfono o RIF normalizado)
  nota       TEXT,
  creado_en  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (cuenta_id, tipo, valor)
);
COMMENT ON TABLE public.clientes_valores_relleno IS 'OP-2026-113: teléfonos y documentos de relleno que no generan avisos de cliente parecido.';
ALTER TABLE public.clientes_valores_relleno ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.clientes_valores_relleno FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.clientes_valores_relleno TO service_role;

-- Cámara de Auditoría 2.0 (regla OP-2026-110: toda tabla nueva de negocio la lleva).
CREATE TRIGGER trg_auditoria_camara
  AFTER INSERT OR UPDATE OR DELETE ON public.clientes_valores_relleno
  FOR EACH ROW EXECUTE FUNCTION public.registrar_cambio_auditoria();

INSERT INTO public.clientes_valores_relleno (cuenta_id, tipo, valor, nota) VALUES
  (NULL, 'telefono',  public.op113_clave_telefono('+584000000000'), 'Relleno genérico'),
  (NULL, 'telefono',  public.op113_clave_telefono('4120000000'),    'Relleno genérico'),
  (NULL, 'telefono',  public.op113_clave_telefono('+584144257691'), 'Teléfono de la empresa'),
  (NULL, 'documento', public.op113_normalizar_rif('V4444444'),    'Relleno'),
  (NULL, 'documento', public.op113_normalizar_rif('V00000000'),   'Relleno'),
  (NULL, 'documento', public.op113_normalizar_rif('V40000000'),   'Relleno'),
  (NULL, 'documento', public.op113_normalizar_rif('V500000000'),  'Relleno'),
  (NULL, 'documento', public.op113_normalizar_rif('J5000000000'), 'Relleno');

-- ── 3. Marca de posible duplicado ───────────────────────────────────────────
ALTER TABLE public.clientes
  ADD COLUMN posible_duplicado_de UUID REFERENCES public.clientes(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.clientes.posible_duplicado_de IS 'OP-2026-113: al crearse se parecía a este cliente (nombre, teléfono o documento). Para revisión de administración.';

-- ── 4. Búsqueda de parecidos ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.buscar_clientes_parecidos(
  p_cuenta_id UUID, p_nombre TEXT, p_telefono TEXT, p_rif TEXT,
  p_excluir UUID DEFAULT NULL, p_limite INTEGER DEFAULT 5
)
RETURNS TABLE (cliente_id UUID, nombre TEXT, vendedor_nombre TEXT, activo BOOLEAN, motivos TEXT[])
LANGUAGE sql STABLE
SET search_path = public
AS $$
  WITH tel AS MATERIALIZED (
    SELECT CASE WHEN t IS NULL OR t ~ '^(\d)\1+$' OR t ~ '0000000$' THEN NULL ELSE t END AS t
      FROM (SELECT public.op113_clave_telefono(p_telefono) AS t) x
  ), trab AS MATERIALIZED (
    -- ¿El teléfono es de un trabajador? ("personal de la empresa" o usuario del sistema). Un teléfono de
    -- trabajador puesto a un cliente es un error de carga: se avisa aparte y NO cuenta como duplicado.
    SELECT w.id, w.nombre
      FROM tel,
           LATERAL (SELECT c.id, c.nombre FROM public.clientes c
                     WHERE c.cuenta_id = p_cuenta_id AND c.tipo_cliente = 'personal'
                       AND public.op113_clave_telefono(c.telefono) = tel.t
                       AND (p_excluir IS NULL OR c.id <> p_excluir)
                    UNION ALL
                    SELECT NULL::uuid, u.nombre FROM public.usuarios u
                     WHERE u.cuenta_id = p_cuenta_id AND u.activo
                       AND public.op113_clave_telefono(u.telefono) = tel.t
                    LIMIT 1) w
     WHERE tel.t IS NOT NULL
  ), q AS MATERIALIZED (   -- MATERIALIZED: la consulta del usuario (y la lista de relleno) se evalúa UNA vez, no por cada cliente
    SELECT public.op113_clave_nombre(p_nombre) AS nkey,
           CASE WHEN tel.t IS NULL
                  OR EXISTS (SELECT 1 FROM trab)
                  OR EXISTS (SELECT 1 FROM public.clientes_valores_relleno r
                              WHERE r.tipo = 'telefono' AND r.valor = tel.t
                                AND (r.cuenta_id IS NULL OR r.cuenta_id = p_cuenta_id))
                THEN NULL ELSE tel.t END AS tkey,
           CASE WHEN EXISTS (SELECT 1 FROM public.clientes_valores_relleno r
                              WHERE r.tipo = 'documento' AND r.valor = public.op113_normalizar_rif(p_rif)
                                AND (r.cuenta_id IS NULL OR r.cuenta_id = p_cuenta_id))
                THEN NULL ELSE public.op113_doc_letra(p_rif) END AS dl,
           public.op113_doc_numero(p_rif) AS dnum
      FROM tel
  ), cand AS (
    SELECT c.id, c.nombre, c.activo, c.vendedor_id,
           array_remove(ARRAY[
             CASE WHEN q.dl IS NOT NULL AND length(q.dnum) >= 6 AND k.dl = q.dl
                   AND (k.dnum = q.dnum OR k.dnum = left(q.dnum, length(q.dnum) - 1) OR q.dnum = left(k.dnum, length(k.dnum) - 1))
                  THEN 'documento' END,
             CASE WHEN q.tkey IS NOT NULL AND k.tkey = q.tkey THEN 'telefono' END,
             CASE WHEN q.nkey IS NOT NULL AND k.nkey = q.nkey THEN 'nombre' END
           ], NULL) AS motivos
      FROM public.clientes c
      CROSS JOIN q
      -- Cada clave se calcula una sola vez por cliente; la del nombre (la más cara) solo si hace falta.
      CROSS JOIN LATERAL (SELECT public.op113_doc_letra(c.rif_cedula) AS dl,
                                 public.op113_doc_numero(c.rif_cedula) AS dnum,
                                 public.op113_clave_telefono(c.telefono) AS tkey,
                                 CASE WHEN q.nkey IS NOT NULL
                                       AND translate(lower(c.nombre), 'áéíóúüñàèìòùç', 'aeiouunaeiouc') LIKE '%' || split_part(q.nkey, ' ', 1) || '%'
                                      THEN public.op113_clave_nombre(c.nombre) END AS nkey
                          OFFSET 0) k   -- OFFSET 0: obliga a calcular cada clave una vez (sin esto, la base las repetía)
     WHERE c.cuenta_id = p_cuenta_id
       AND c.tipo_cliente IS DISTINCT FROM 'personal'
       AND (p_excluir IS NULL OR c.id <> p_excluir)
  ), res AS (
    SELECT cand.id, cand.nombre, u.nombre AS vendedor_nombre, cand.activo, cand.motivos
      FROM cand LEFT JOIN public.usuarios u ON u.id = cand.vendedor_id
     WHERE cardinality(cand.motivos) > 0
    UNION ALL
    SELECT trab.id, trab.nombre, NULL, true, ARRAY['telefono_trabajador'] FROM trab
  )
  SELECT id, nombre, vendedor_nombre, activo, motivos
    FROM res
   ORDER BY ('telefono_trabajador' = ANY(motivos)) DESC, ('documento' = ANY(motivos)) DESC,
            ('telefono' = ANY(motivos)) DESC, cardinality(motivos) DESC, nombre
   LIMIT GREATEST(1, LEAST(COALESCE(p_limite, 5), 20));
$$;

REVOKE ALL ON FUNCTION public.buscar_clientes_parecidos(UUID, TEXT, TEXT, TEXT, UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.buscar_clientes_parecidos(UUID, TEXT, TEXT, TEXT, UUID, INTEGER) TO service_role;

COMMIT;
