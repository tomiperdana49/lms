import { useEffect, useState } from 'react';
import { AlertTriangle, Building2, UsersRound, Wallet } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { API_BASE_URL } from '../config';

type BudgetLevel = 'ok' | 'warning' | 'over';

interface BudgetSummary {
    members: number;
    budget_members: number;
    budget: number;
    used: number;
    remaining: number;
    percent: number | null;
    level: BudgetLevel;
}

interface BudgetOverview {
    period: { start: string; end: string };
    alert_percent: number;
    team: (BudgetSummary & { leader_name: string }) | null;
    division: (BudgetSummary & { name: string }) | null;
}

const rupiah = (n: number) => `Rp ${Math.round(n).toLocaleString('id-ID')}`;

const LEVEL_STYLE: Record<BudgetLevel, { bar: string; text: string; badge: string }> = {
    ok: { bar: 'bg-emerald-500', text: 'text-emerald-700', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    warning: { bar: 'bg-amber-500', text: 'text-amber-700', badge: 'bg-amber-50 text-amber-700 border-amber-200' },
    over: { bar: 'bg-rose-500', text: 'text-rose-700', badge: 'bg-rose-50 text-rose-700 border-rose-200' }
};

// Learning budget for a leader at two levels - their team (direct reports) and their division -
// with an alert once either has used the alert share (90%) of its budget. Hidden for anyone without
// direct reports.
const TeamBudgetCard = () => {
    const { t } = useTranslation('dashboardHome');
    const [data, setData] = useState<BudgetOverview | null>(null);

    useEffect(() => {
        fetch(`${API_BASE_URL}/api/learning-budget/overview`)
            .then(res => (res.ok ? res.json() : null))
            .then(d => setData(d && d.team ? d : null))
            .catch(() => setData(null));
    }, []);

    if (!data?.team) return null;

    const rows = [
        { key: 'team', icon: <UsersRound size={16} />, label: t('teamBudget.team'), sub: t('teamBudget.teamSub', { count: data.team.members }), s: data.team },
        ...(data.division ? [{ key: 'division', icon: <Building2 size={16} />, label: t('teamBudget.division', { name: data.division.name }), sub: t('teamBudget.divisionSub', { count: data.division.members }), s: data.division }] : [])
    ];
    const alerts = rows.filter(r => r.s.level !== 'ok');

    return (
        <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-2.5 min-w-0">
                    <div className="p-2 rounded-xl bg-emerald-50 text-emerald-600 shrink-0">
                        <Wallet size={18} />
                    </div>
                    <div className="min-w-0">
                        <h2 className="font-black text-slate-800 text-base sm:text-lg truncate">{t('teamBudget.title')}</h2>
                        <p className="text-[11px] text-slate-400">{t('teamBudget.period', { year: data.period.start.slice(0, 4) })}</p>
                    </div>
                </div>
            </div>

            {alerts.length > 0 && (
                <div className="mb-4 space-y-2">
                    {alerts.map(r => (
                        <div key={r.key} className={`flex items-start gap-2 rounded-2xl border px-3 py-2.5 text-xs font-semibold ${LEVEL_STYLE[r.s.level].badge}`}>
                            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                            <span>
                                {r.s.level === 'over'
                                    ? t('teamBudget.alertOver', { name: r.label, amount: rupiah(-r.s.remaining) })
                                    : t('teamBudget.alertWarning', { name: r.label, percent: r.s.percent?.toLocaleString('id-ID'), amount: rupiah(r.s.remaining) })}
                            </span>
                        </div>
                    ))}
                </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {rows.map(r => {
                    const style = LEVEL_STYLE[r.s.level];
                    const width = r.s.budget > 0 ? Math.min((r.s.used / r.s.budget) * 100, 100) : (r.s.used > 0 ? 100 : 0);
                    return (
                        <div key={r.key} className="rounded-2xl bg-slate-50 p-4">
                            <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                    <span className="text-slate-500 shrink-0">{r.icon}</span>
                                    <div className="min-w-0">
                                        <p className="font-bold text-slate-700 text-sm truncate">{r.label}</p>
                                        <p className="text-[11px] text-slate-400">{r.sub}</p>
                                    </div>
                                </div>
                                <span className={`text-xs font-black shrink-0 ${style.text}`}>
                                    {r.s.percent === null ? '-' : `${r.s.percent.toLocaleString('id-ID')}%`}
                                </span>
                            </div>
                            <div className="mt-3 flex items-baseline gap-1 flex-wrap">
                                <span className="text-lg font-black text-slate-800">{rupiah(r.s.used)}</span>
                                <span className="text-xs font-bold text-slate-400">/ {rupiah(r.s.budget)}</span>
                            </div>
                            <div className="mt-2 w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                                <div className={`h-full rounded-full ${style.bar}`} style={{ width: `${width}%` }} />
                            </div>
                            <p className={`mt-2 text-xs font-bold ${r.s.remaining < 0 ? 'text-rose-600' : 'text-slate-500'}`}>
                                {r.s.remaining < 0
                                    ? t('teamBudget.overBy', { amount: rupiah(-r.s.remaining) })
                                    : t('teamBudget.remaining', { amount: rupiah(r.s.remaining) })}
                            </p>
                        </div>
                    );
                })}
            </div>
            <p className="mt-3 text-[11px] text-slate-400">{t('teamBudget.note', { percent: data.alert_percent })}</p>
        </div>
    );
};

export default TeamBudgetCard;
