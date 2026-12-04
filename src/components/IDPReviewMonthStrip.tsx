import { useTranslation } from 'react-i18next';
import type { IDPPlan } from '../types';
import { idpReviewCadence } from '../utils/idpReviewCadence';

// Builds the monthly review strip: one entry per calendar month of the plan's period year, from
// January - or from the employee's join month when they joined during that year - through the
// current month (or through December once the period year has fully elapsed), marking whether a
// supervisor review landed in that month. Each entry is labelled with its calendar month number.
// Starts from the join date rather than the IDP's created_by_date: reviews can predate that date
// (e.g. a plan filled in on paper first), and a later created_by_date would hide them.
const reviewMonthStrip = (plan: IDPPlan): { key: string; month: number; reviewed: boolean }[] => {
    const reviewedSet = new Set((plan.reviewed_year_months || '').split(',').filter(Boolean));

    let startY = plan.period_year, startM = 0;
    const joined = plan.employee_join_date ? new Date(plan.employee_join_date) : null;
    if (joined && !isNaN(joined.getTime()) && joined.getFullYear() >= plan.period_year) {
        startY = joined.getFullYear();
        startM = joined.getMonth();
    }

    const now = new Date();
    let endY = plan.period_year < now.getFullYear() ? plan.period_year : now.getFullYear();
    let endM = plan.period_year < now.getFullYear() ? 11 : now.getMonth();

    // An archived plan's employee has resigned - no review is due after their resign month.
    const resigned = plan.is_archived && plan.employee_resign_date ? new Date(plan.employee_resign_date) : null;
    if (resigned && !isNaN(resigned.getTime()) && (resigned.getFullYear() < endY || (resigned.getFullYear() === endY && resigned.getMonth() < endM))) {
        endY = resigned.getFullYear();
        endM = resigned.getMonth();
    }

    const months: { key: string; month: number; reviewed: boolean }[] = [];
    let y = startY, m = startM, count = 0;
    while ((y < endY || (y === endY && m <= endM)) && count < 36) {
        const key = `${y}-${String(m + 1).padStart(2, '0')}`;
        months.push({ key, month: m + 1, reviewed: reviewedSet.has(key) });
        count++;
        m++;
        if (m > 11) { m = 0; y++; }
    }
    return months;
};

// Groups the monthly strip into the plan's review periods: "3-4" covers March-April for a plan
// reviewed every 2 months, and counts as reviewed when either month has a review.
const reviewPeriodStrip = (plan: IDPPlan): { key: string; label: string; reviewed: boolean }[] => {
    const c = idpReviewCadence(plan);
    const periods: { key: string; label: string; reviewed: boolean }[] = [];
    for (const { key, month, reviewed } of reviewMonthStrip(plan)) {
        const start = Math.floor((month - 1) / c) * c + 1;
        const periodKey = `${key.slice(0, 4)}-${start}`;
        const last = periods[periods.length - 1];
        if (last && last.key === periodKey) { last.reviewed ||= reviewed; continue; }
        periods.push({ key: periodKey, label: c > 1 ? `${start}-${start + c - 1}` : String(start), reviewed });
    }
    return periods;
};

// Review history row (one dot per month, or per 2-3 month period for units HR set so) shown on an approved plan's card, in both the HR (IDPManager) and the
// leader's team view (IDPPage). Needs reviewed_year_months / employee_join_date on the plan.
export default function IDPReviewMonthStrip({ plan, className = 'mt-3' }: { plan: IDPPlan; className?: string }) {
    const { t } = useTranslation('idpPage');
    if (plan.status !== 'Approved') return null;
    const strip = reviewPeriodStrip(plan);
    const cadence = idpReviewCadence(plan);
    if (strip.length === 0) return null;
    return (
        <div className={`${className} flex items-center flex-wrap gap-2`}>
            <span className="text-xs font-semibold text-gray-400">
                {cadence > 1 ? t('admin.reviewStripLabelEvery', { count: cadence }) : t('admin.reviewStripLabel')}
            </span>
            {strip.map(({ key, label, reviewed }) => (
                <span
                    key={key}
                    title={reviewed ? t('admin.reviewedThisMonth') : t('admin.notReviewedThisMonth')}
                    className={`h-6 flex items-center justify-center rounded-full text-[11px] font-bold text-white shrink-0 ${cadence > 1 ? 'px-2' : 'w-6'} ${reviewed ? 'bg-emerald-500' : 'bg-rose-500'}`}
                >
                    {label}
                </span>
            ))}
        </div>
    );
}
