import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, CalendarDays, CheckCircle2, ClipboardList, ExternalLink, Lightbulb, Plus, Users } from 'lucide-react';
import { API_BASE_URL } from '../config';

interface RecCourse { id: number; title: string; duration: string; completed: boolean }
interface RecSession { id: number; title: string; date: string; time: string; type: string; location: string; invited: boolean }
interface RecPlan { id: number; title: string; period_start: string; period_end: string }
interface RecExternal { id: number; title: string; vendor: string; category: string; location: string; registration_fee: number; participants: number; taken_by_me: boolean }
interface RecGap {
    competency_name: string;
    competency_type: string;
    standard: number;
    actual: number;
    gap: number;
    courses: RecCourse[];
    sessions: RecSession[];
    plans: RecPlan[];
    externals: RecExternal[];
}
interface RecResponse {
    period: { quarter: number; year: number } | null;
    gaps: RecGap[];
    idp_plan_id: number | null;
    idp_actions: string[];
    can_add_to_idp: boolean;
    is_self: boolean;
}

interface CompetencyRecommendationsProps {
    employeeId: string;
    // Omit both for the employee's latest assessed quarter.
    quarter?: number;
    year?: number;
    // Called after an action was added to the IDP, so a page showing that IDP can reload it.
    onIdpChanged?: () => void;
    // While the IDP form is open, a recommendation goes into the form's rows instead of the
    // saved IDP (saving the form would otherwise overwrite it). Returns false if already there.
    onAddAction?: (description: string, targetTime: string) => boolean;
}

const ymdLabel = (ymd: string, opts: Intl.DateTimeFormatOptions) => {
    const [y, m, d] = ymd.split('-').map(Number);
    if (!y || !m) return ymd;
    return new Date(Date.UTC(y, m - 1, d || 1)).toLocaleDateString('id-ID', { ...opts, timeZone: 'UTC' });
};

// "Close your competency gap" panel: for each competency below standard in a quarter, the learning
// tagged with it, with a one-click "add to IDP" for the employee (or HR).
const CompetencyRecommendations = ({ employeeId, quarter, year, onIdpChanged, onAddAction }: CompetencyRecommendationsProps) => {
    const { t } = useTranslation('competencyTags');
    const [data, setData] = useState<RecResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState<string | null>(null);
    const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

    const load = useCallback(async () => {
        if (!employeeId) return;
        setLoading(true);
        try {
            const params = new URLSearchParams({ employee_id: employeeId });
            if (quarter && year) {
                params.set('quarter', String(quarter));
                params.set('year', String(year));
            }
            const res = await fetch(`${API_BASE_URL}/api/competency-recommendations?${params}`);
            setData(res.ok ? await res.json() : null);
        } catch {
            setData(null);
        } finally {
            setLoading(false);
        }
    }, [employeeId, quarter, year]);

    useEffect(() => { load(); }, [load]);

    if (loading) return <div className="text-sm text-slate-400 p-4">{t('recommendations.loading')}</div>;
    if (!data || !data.period) return null;

    const periodLabel = `Q${data.period.quarter} ${data.period.year}`;
    const inIdp = new Set(data.idp_actions);

    const addToIdp = async (description: string, targetTime = '') => {
        if (onAddAction) {
            onAddAction(description, targetTime);
            setData(d => d ? { ...d, idp_actions: [...d.idp_actions, description] } : d);
            setMessage({ type: 'success', text: t('recommendations.addedToForm') });
            return;
        }
        if (!data.idp_plan_id) return;
        setBusy(description);
        setMessage(null);
        try {
            const res = await fetch(`${API_BASE_URL}/api/idp/${data.idp_plan_id}/action-items`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action_description: description, target_time: targetTime })
            });
            if (!res.ok && res.status !== 409) throw new Error();
            setData(d => d ? { ...d, idp_actions: [...d.idp_actions, description] } : d);
            setMessage({ type: 'success', text: t('recommendations.addedToIdp') });
            onIdpChanged?.();
        } catch {
            setMessage({ type: 'error', text: t('recommendations.addFailed') });
        } finally {
            setBusy(null);
        }
    };

    const idpButton = (description: string, targetTime?: string) => {
        if (!onAddAction && !data.can_add_to_idp) return null;
        if (inIdp.has(description)) {
            return <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600"><CheckCircle2 size={12} />{t('recommendations.inIdp')}</span>;
        }
        return (
            <button
                type="button"
                disabled={busy !== null}
                onClick={() => addToIdp(description, targetTime)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-bold hover:bg-indigo-100 disabled:opacity-50"
            >
                <Plus size={12} />{t('recommendations.addToIdp')}
            </button>
        );
    };

    const itemRow = 'flex flex-wrap items-center justify-between gap-2 py-2';

    return (
        <div className="bg-white rounded-2xl shadow-sm border border-slate-100 p-5 space-y-4">
            <div className="flex items-start gap-3">
                <div className="p-2 rounded-xl bg-amber-50 text-amber-600"><Lightbulb size={18} /></div>
                <div>
                    <h3 className="font-bold text-slate-800">{t('recommendations.title')}</h3>
                    <p className="text-xs text-slate-500">{t('recommendations.subtitle', { period: periodLabel })}</p>
                </div>
            </div>

            {message && (
                <div className={`text-sm px-3 py-2 rounded-lg ${message.type === 'success' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>{message.text}</div>
            )}
            {data.gaps.length > 0 && !data.idp_plan_id && data.is_self && !onAddAction && (
                <p className="text-xs text-slate-500 bg-slate-50 rounded-lg px-3 py-2">{t('recommendations.noIdp')}</p>
            )}

            {data.gaps.length === 0 ? (
                <p className="text-sm text-slate-500 italic">{t('recommendations.noGap')}</p>
            ) : (
                <div className="space-y-3">
                    {data.gaps.map(g => {
                        const vars = { competency: g.competency_name, actual: g.actual, standard: g.standard };
                        const hasAny = g.courses.length + g.sessions.length + g.plans.length + g.externals.length > 0;
                        return (
                            <div key={g.competency_name} className="border border-slate-100 rounded-xl p-4">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                        <p className="font-semibold text-slate-800">{g.competency_name}</p>
                                        <p className="text-xs text-slate-500">{t('recommendations.gapLine', { standard: g.standard, actual: g.actual })}</p>
                                    </div>
                                    <span className="text-xs font-bold px-2 py-1 rounded-lg bg-rose-50 text-rose-600">{t('recommendations.gapBadge', { gap: g.gap })}</span>
                                </div>

                                {!hasAny && (
                                    <div className={itemRow}>
                                        <p className="text-sm text-slate-500">{t('recommendations.nothingTagged')}</p>
                                        {idpButton(t('recommendations.actionGeneric', vars))}
                                    </div>
                                )}

                                {g.courses.length > 0 && (
                                    <div className="mt-3">
                                        <p className="text-[11px] font-bold uppercase text-slate-400 flex items-center gap-1"><BookOpen size={12} />{t('recommendations.courses')}</p>
                                        <div className="divide-y divide-slate-50">
                                            {g.courses.map(c => (
                                                <div key={c.id} className={itemRow}>
                                                    <div className="text-sm text-slate-700">
                                                        {c.title}
                                                        {c.duration && <span className="text-xs text-slate-400"> • {c.duration}</span>}
                                                        {c.completed && <span className="ml-2 text-xs font-semibold text-emerald-600">{t('recommendations.completed')}</span>}
                                                    </div>
                                                    <div className="flex items-center gap-2">
                                                        <a href="/courses" className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline"><ExternalLink size={12} />{t('recommendations.openCourse')}</a>
                                                        {!c.completed && idpButton(t('recommendations.actionCourse', { ...vars, title: c.title }))}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                {g.sessions.length > 0 && (
                                    <div className="mt-3">
                                        <p className="text-[11px] font-bold uppercase text-slate-400 flex items-center gap-1"><CalendarDays size={12} />{t('recommendations.sessions')}</p>
                                        <div className="divide-y divide-slate-50">
                                            {g.sessions.map(s => {
                                                const dateLabel = ymdLabel(s.date, { day: 'numeric', month: 'short', year: 'numeric' });
                                                return (
                                                    <div key={s.id} className={itemRow}>
                                                        <div className="text-sm text-slate-700">
                                                            {s.title}
                                                            <span className="text-xs text-slate-400"> • {dateLabel}{s.time ? `, ${s.time}` : ''}{s.type ? ` • ${s.type}` : ''}</span>
                                                            {s.invited && <span className="ml-2 text-xs font-semibold text-emerald-600">{t('recommendations.invited')}</span>}
                                                        </div>
                                                        <div className="flex items-center gap-2">
                                                            <a href="/training/internal" className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline"><ExternalLink size={12} />{t('recommendations.openSession')}</a>
                                                            {idpButton(t('recommendations.actionSession', { ...vars, title: s.title }), dateLabel)}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}

                                {g.plans.length > 0 && (
                                    <div className="mt-3">
                                        <p className="text-[11px] font-bold uppercase text-slate-400 flex items-center gap-1"><ClipboardList size={12} />{t('recommendations.plans')}</p>
                                        <div className="divide-y divide-slate-50">
                                            {g.plans.map(p => {
                                                const period = t('recommendations.planPeriod', {
                                                    start: ymdLabel(p.period_start, { month: 'short', year: 'numeric' }),
                                                    end: ymdLabel(p.period_end, { month: 'short', year: 'numeric' })
                                                });
                                                return (
                                                    <div key={p.id} className={itemRow}>
                                                        <div className="text-sm text-slate-700">{p.title}<span className="text-xs text-slate-400"> • {period}</span></div>
                                                        {idpButton(t('recommendations.actionPlan', { ...vars, title: p.title }), period)}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}

                                {g.externals.length > 0 && (
                                    <div className="mt-3">
                                        <p className="text-[11px] font-bold uppercase text-slate-400 flex items-center gap-1"><Users size={12} />{t('recommendations.externals')}</p>
                                        <div className="divide-y divide-slate-50">
                                            {g.externals.map(x => (
                                                <div key={x.id} className={itemRow}>
                                                    <div className="text-sm text-slate-700">
                                                        {x.title}
                                                        <span className="text-xs text-slate-400">
                                                            {x.vendor ? ` • ${x.vendor}` : ''} • {t('recommendations.participants', { count: x.participants })}
                                                        </span>
                                                        {x.taken_by_me && <span className="ml-2 text-xs font-semibold text-emerald-600">{t('recommendations.takenByMe')}</span>}
                                                    </div>
                                                    <div className="flex items-center gap-2">
                                                        {!x.taken_by_me && data.is_self && (
                                                            <a href={`/training/external?suggest=${x.id}`} className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline"><ExternalLink size={12} />{t('recommendations.requestExternal')}</a>
                                                        )}
                                                        {!x.taken_by_me && idpButton(t('recommendations.actionExternal', { ...vars, title: x.title }))}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

export default CompetencyRecommendations;
