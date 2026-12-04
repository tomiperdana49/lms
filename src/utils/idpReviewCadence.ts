import type { IDPPlan } from '../types';

// The calendar review period (in months, set by HR per unit) a plan is reviewed in - 1 when unset.
export const idpReviewCadence = (plan: IDPPlan): number => [1, 2, 3].includes(Number(plan.review_cadence_months)) ? Number(plan.review_cadence_months) : 1;

// Whether the plan has a review logged in the review period that contains today (this month, or
// e.g. this Mar-Apr for a plan reviewed every 2 months).
export const isReviewedThisPeriod = (plan: IDPPlan): boolean => {
    const c = idpReviewCadence(plan);
    const now = new Date();
    const start = Math.floor(now.getMonth() / c) * c;
    const reviewed = (plan.reviewed_year_months || '').split(',');
    for (let m = start; m < start + c; m++) {
        if (reviewed.includes(`${now.getFullYear()}-${String(m + 1).padStart(2, '0')}`)) return true;
    }
    return false;
};
