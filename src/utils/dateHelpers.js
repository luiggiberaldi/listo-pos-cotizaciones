export function getLocalISODate(d = new Date()) {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/**
 * Rango de un solo día
 * @param {number} offset 0 = hoy, -1 = ayer, etc.
 */
export function getDayRange(offset = 0) {
    const now = new Date();
    const d = new Date(now);
    d.setDate(now.getDate() + offset);
    // Si offset es mayor a 0, y la fecha es futura, limitamos a 'now'? 
    // Para días no suele ser necesario si es solo para rangos "pasados" o "presente".
    // Siguiendo el patrón, no pasamos de 'hoy' si el fin del día es en el futuro.
    // Como es de un solo día, from y to son iguales.
    const dStr = getLocalISODate(d);
    return { from: dStr, to: dStr };
}

/**
 * Rango de semana lunes-domingo
 * @param {number} offset 0 = esta semana, -1 = semana pasada, etc.
 */
export function getWeekRange(offset = 0) {
    const now = new Date();
    const day = now.getDay(); // 0=dom, 1=lun...
    const diffToMon = day === 0 ? -6 : 1 - day;
    const monday = new Date(now);
    monday.setDate(now.getDate() + diffToMon + offset * 7);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    // Si sunday es futuro, usar hoy
    const end = sunday > now ? now : sunday;
    return { from: getLocalISODate(monday), to: getLocalISODate(end) };
}

/**
 * Sábado en formato ISO local: hoy si es sábado, o el próximo (offset semanas).
 * TZ-local seguro (no usa toISOString → no sufre el salto UTC de las noches VE).
 * @param {number} offset 0 = sábado actual/próximo, 1 = el siguiente, etc.
 */
export function getSabadoActualOFuturo(offset = 0) {
    const now = new Date();
    const day = now.getDay(); // 0=dom ... 6=sab
    const dias = day === 6 ? 0 : (6 - day + 7) % 7;
    const d = new Date(now);
    d.setDate(now.getDate() + dias + offset * 7);
    return getLocalISODate(d);
}

/**
 * Rango de un solo día: el sábado más reciente (hoy si es sábado).
 * Alineado con la regla de comisión por cliente ajeno (aplica los sábados).
 * @param {number} offset 0 = último sábado, -1 = sábado anterior, etc.
 */
export function getUltimoSabadoRange(offset = 0) {
    const now = new Date();
    const day = now.getDay(); // 0=dom ... 6=sab
    const daysBackToSaturday = day === 6 ? 0 : (day - 6 + 7) % 7;
    const d = new Date(now);
    d.setDate(now.getDate() - daysBackToSaturday + offset * 7);
    const dStr = getLocalISODate(d);
    return { from: dStr, to: dStr };
}

/**
 * Corte semanal de comisiones: viernes a jueves (OP-2026-149).
 * - De sábado a jueves: muestra el corte EN CURSO (último viernes → hoy).
 *   En jueves ya cubre los 7 días completos (viernes → jueves).
 * - En viernes (día de pago): conserva el corte recién cerrado (viernes anterior → jueves ayer)
 *   para liquidar con un solo clic.
 * - Con offset < 0 (ej. -1): siempre devuelve el corte completo cerrado (viernes → jueves).
 * @param {number} offset 0 = corte actual (en curso sáb–jue / recién cerrado en viernes), -1 = corte anterior
 * @param {Date} [referencia] fecha de referencia opcional (útil para pruebas)
 */
export function getCorteSemanalRange(offset = 0, referencia = new Date()) {
    const now = new Date(referencia);
    const day = now.getDay(); // 0=dom, 1=lun, 2=mar, 3=mié, 4=jue, 5=vie, 6=sáb

    const start = new Date(now);
    const end = new Date(now);

    if (day === 5) {
        // Viernes (día de liquidación): corte recién cerrado (viernes anterior → jueves ayer)
        end.setDate(now.getDate() - 1 + offset * 7);
        start.setDate(end.getDate() - 6);
    } else {
        // Sábado a jueves: corte en curso desde el viernes más reciente hasta hoy
        const daysSinceFriday = (day - 5 + 7) % 7; // sáb=1, dom=2, lun=3, mar=4, mié=5, jue=6
        start.setDate(now.getDate() - daysSinceFriday + offset * 7);
        if (offset === 0) {
            // Corte en curso: hasta hoy (en jueves ya equivale a start + 6)
            end.setTime(now.getTime());
        } else {
            // Cortes anteriores/posteriores completos de 7 días (viernes → jueves)
            end.setTime(start.getTime());
            end.setDate(start.getDate() + 6);
        }
    }

    const previousEnd = new Date(start);
    previousEnd.setDate(start.getDate() - 1);
    const previousStart = new Date(previousEnd);
    previousStart.setDate(previousEnd.getDate() - 6);

    return {
        from: getLocalISODate(start),
        to: getLocalISODate(end),
        prevFrom: getLocalISODate(previousStart),
        prevTo: getLocalISODate(previousEnd),
    };
}

/**
 * Rango de mes completo
 * @param {number} offset 0 = este mes, -1 = mes pasado, etc.
 */
export function getMonthRange(offset = 0) {
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    const last = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0);
    const end = last > now ? now : last;
    return { from: getLocalISODate(first), to: getLocalISODate(end) };
}

export function getDateRange(rangeId) {
    const now = new Date();
    const todayStr = getLocalISODate(now);

    switch (rangeId) {
        case 'today': {
            return { from: todayStr, to: todayStr };
        }
        case 'week': {
            const d = new Date(now);
            d.setDate(d.getDate() - d.getDay()); // domingo
            return { from: getLocalISODate(d), to: todayStr };
        }
        case 'month': {
            const d = new Date(now.getFullYear(), now.getMonth(), 1);
            return { from: getLocalISODate(d), to: todayStr };
        }
        case 'lastMonth': {
            const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
            const end = new Date(now.getFullYear(), now.getMonth(), 0);
            return { from: getLocalISODate(d), to: getLocalISODate(end) };
        }
        default:
            return { from: todayStr, to: todayStr };
    }
}
