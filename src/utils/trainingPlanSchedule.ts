// Schedule pattern helpers for Training Plans (see TRAINING PLAN in server/server.js).

// One recurring day: weekday 0-6 (0 = Sunday); week 0 = every week, 1-5 = n-th of the month, -1 = last.
export interface ScheduleRule { weekday: number; week: number; start_time: string; end_time: string }

const ymOf = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}`;

// Planned sessions per month from the schedule rules - mirrors computeMonthlyTargets in server.js.
export const computeMonthlyTargets = (rules: ScheduleRule[], start: string, end: string): Record<string, number> => {
    const out: Record<string, number> = {};
    if (!rules.length || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return out;
    const d = new Date(`${start}T00:00:00Z`);
    const last = new Date(`${end}T00:00:00Z`);
    for (let guard = 0; d <= last && guard < 3700; guard++, d.setUTCDate(d.getUTCDate() + 1)) {
        const day = d.getUTCDate();
        const daysInMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
        const nth = Math.floor((day - 1) / 7) + 1;
        const isLast = day + 7 > daysInMonth;
        if (rules.some(r => r.weekday === d.getUTCDay() && (r.week === 0 || r.week === nth || (r.week === -1 && isLast)))) {
            const ym = ymOf(d.getUTCFullYear(), d.getUTCMonth() + 1);
            out[ym] = (out[ym] || 0) + 1;
        }
    }
    return out;
};

// "Setiap Senin 09:30-12:00; Selasa minggu ke-3 13:00-15:00" (+ the free-text note).
type TFn = (key: string, opts?: Record<string, unknown>) => string;
export const scheduleLabel = (plan: { schedule_rules?: ScheduleRule[]; schedule_note?: string }, t: TFn): string => {
    const days = t('form.weekdays', { returnObjects: true }) as unknown as string[];
    const rules = (plan.schedule_rules || []).map(r => {
        const when = r.week === 0 ? t('schedule.every', { day: days[r.weekday] })
            : r.week === -1 ? t('schedule.last', { day: days[r.weekday] })
                : t('schedule.nth', { day: days[r.weekday], n: r.week });
        const time = r.start_time ? ` ${r.start_time}${r.end_time ? `-${r.end_time}` : ''}` : '';
        return `${when}${time}`;
    });
    return [rules.join('; '), plan.schedule_note].filter(Boolean).join(' • ');
};
