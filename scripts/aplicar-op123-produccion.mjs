// scripts/aplicar-op123-produccion.mjs
// Aplicador con guardas de la migración 329_abono_sobrante_y_pareja.sql en PRODUCCIÓN (OP-2026-123).
// - Modo por defecto (--dry-run): SOLO LECTURA. Verifica conectividad, paridad del esquema y guarda respaldo previo.
// - Modo real: exige pasar exactamente --confirmar-produccion=OP-2026-123.
// - Reversa inmediata disponible en: supabase/migrations/329_abono_sobrante_y_pareja_rollback.sql

import fs from 'node:fs';
import path from 'node:path';

const MAIN_REF = 'oyfyuszgjwcepjpngclv';
const args = process.argv.slice(2);
const confirmar = args.includes('--confirmar-produccion=OP-2026-123');
const rollback = args.includes('--rollback');

function leerTokenPrincipal() {
  const candidatos = [
    path.resolve('.env'),
    path.resolve('../construacero/.env'),
  ];
  for (const p of candidatos) {
    if (!fs.existsSync(p)) continue;
    const m = fs.readFileSync(p, 'utf8').match(/^SUPABASE_ACCESS_TOKEN=(.+)$/m);
    if (m) return m[1].trim().replace(/^['"]|['"]$/g, '');
  }
  return process.env.MAIN_SUPABASE_ACCESS_TOKEN || '';
}

const token = leerTokenPrincipal();
if (!token) {
  console.error('❌ Falta token de acceso de producción (.env o MAIN_SUPABASE_ACCESS_TOKEN).');
  process.exit(2);
}

async function sql(query) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${MAIN_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const txt = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${txt.slice(0, 600)}`);
  return txt ? JSON.parse(txt) : [];
}

async function leerTotales() {
  const rows = await sql(`
    SELECT
      (SELECT count(*)::int FROM public.clientes) AS total_clientes,
      (SELECT round(coalesce(sum(saldo_pendiente),0), 2)::text FROM public.clientes) AS suma_deuda,
      (SELECT round(coalesce(sum(saldo_a_favor),0), 2)::text FROM public.clientes) AS suma_favor,
      (SELECT count(*)::int FROM public.cuentas_por_cobrar) AS filas_cxc,
      (SELECT count(*)::int FROM public.v_cxc_pagado_de_mas) AS clientes_pagado_de_mas,
      (SELECT round(coalesce(sum(pagado_de_mas_usd),0), 2)::text FROM public.v_cxc_pagado_de_mas) AS monto_pagado_de_mas,
      (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'cxc_registrar_abono_atomico') AS overloads_abono_atomico,
      EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'cuentas_por_cobrar' AND column_name = 'pago_grupo_id'
      ) AS tiene_pago_grupo_id,
      EXISTS (
        SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'cxc_anular_pago_dividido'
      ) AS tiene_rpc_anular_pareja
  `);
  return rows[0];
}

const sqlPath = path.resolve(
  rollback
    ? 'supabase/migrations/329_abono_sobrante_y_pareja_rollback.sql'
    : 'supabase/migrations/329_abono_sobrante_y_pareja.sql'
);
const sqlContenido = fs.readFileSync(sqlPath, 'utf8');

const antes = await leerTotales();
const backupDir = path.resolve('../construacero-backups/op-2026-123-prod-precheck');
fs.mkdirSync(backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const snapFile = path.join(backupDir, `snapshot-${confirmar ? (rollback ? 'pre-rollback' : 'pre-apply') : 'dry-run'}-${stamp}.json`);
fs.writeFileSync(snapFile, JSON.stringify({ captured_at: new Date().toISOString(), project_ref: MAIN_REF, antes }, null, 2));

console.log('📊 Estado actual en PRODUCCIÓN (antes):', JSON.stringify(antes));
console.log(`💾 Respaldo de control guardado en: ${snapFile}`);

if (!confirmar) {
  console.log('ℹ️ Modo ensayo (--dry-run): NO se tocó producción.');
  console.log('   Para aplicar cuando el dueño lo autorice: node scripts/aplicar-op123-produccion.mjs --confirmar-produccion=OP-2026-123');
} else {
  console.log(`🚀 Aplicando ${path.basename(sqlPath)} en PRODUCCIÓN (${MAIN_REF})...`);
  await sql(sqlContenido);

  const despues = await leerTotales();
  console.log('📊 Estado en PRODUCCIÓN (después):', JSON.stringify(despues));

  const invariantesOk =
    antes.total_clientes === despues.total_clientes &&
    antes.suma_deuda === despues.suma_deuda &&
    antes.suma_favor === despues.suma_favor &&
    antes.filas_cxc === despues.filas_cxc &&
    antes.clientes_pagado_de_mas === despues.clientes_pagado_de_mas &&
    antes.monto_pagado_de_mas === despues.monto_pagado_de_mas &&
    despues.overloads_abono_atomico === 1 &&
    (rollback ? true : (despues.tiene_pago_grupo_id && despues.tiene_rpc_anular_pareja));

  if (!invariantesOk) {
    console.error('❌ ALERTA: alguna invariante cambió inesperadamente. Revisar inmediatamente.');
    process.exitCode = 1;
  } else {
    console.log('✅ Migración verificada al 100%: 0 centavos alterados, 1 sola firma de abono atómico y funciones activas.');
  }
}
