import { useCallback, useEffect, useImperativeHandle, useMemo, useState, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import * as XLSX from 'xlsx-js-style';
import {
    CalendarRange, CheckCircle2, ChevronDown, Download, History, Link2, Pencil, Plus, RefreshCw, Search, Target, Trash2, Unlink, Users, X,
} from 'lucide-react';
import { API_BASE_URL } from '../config';
import type { Employee } from '../types';
import { computeMonthlyTargets, scheduleLabel, type ScheduleRule } from '../utils/trainingPlanSchedule';
import CompetencyTagPicker from './CompetencyTagPicker';

// --- Types (mirror the TRAINING PLAN section of server.js) ---
export interface TrainingPlanAudience {
    mode: 'rule' | 'manual';
    joined_in_period: boolean;
    branches: string[];
    organizations: string[];
    positions: string[];
    job_levels: string[];
    status_joins: string[];
    include_ids: string[];
    exclude_ids: string[];
}

export interface TrainingPlan {
    id: number;
    title: string;
    trainers: string[];
    competency_type: string;
    branches: string[]; // branches the plan runs for; empty = every branch
    target_label: string;
    audience: TrainingPlanAudience;
    schedule_note: string;
    schedule_rules: ScheduleRule[];
    period_start: string;
    period_end: string;
    monthly_targets: Record<string, number>;
    // Competency catalogue names the program develops (see CompetencyTagPicker).
    competency_tags?: string[];
}

interface MonthStat { planned: number; realized: number; scheduled: number; unclosed: number }
interface BranchStat { branch: string; target: number; completed: number }

interface PlanSummary {
    months: Record<string, MonthStat>;
    totals: MonthStat;
    session_achievement: number | null;
    target_participants: number;
    completed_participants: number;
    completed_prior: number; // of which marked "attended before" (no LMS session)
    outstanding_participants: number;
    participant_completion: number | null;
    attendees_targeted: number;
    attendees_self_registered: number;
    branch_stats: BranchStat[];
}

interface ReportRow extends TrainingPlan, PlanSummary { session_count: number }
interface ReportData {
    plans: ReportRow[];
    unlinked_sessions: number;
    // Unique employees across the plans - one person can be targeted by several plans.
    people: { targeted: number; fully_completed: number; with_outstanding: number };
}

interface Participant {
    id_employee: string;
    full_name: string;
    email: string;
    branch_name: string | null;
    organization_name: string | null;
    job_position: string | null;
    join_date: string | null;
    // prior = HR marked them as having attended before the LMS recorded it (prior_note e.g. "2025").
    attended: { date: string | null; session_id: number | null; session_title: string | null; self_registered: boolean; prior?: boolean; prior_note?: string } | null;
    outside_target?: boolean;
}

interface PlanSession {
    id: number; title: string; date: string; time: string; host: string; location: string; type: string;
    status: 'Done' | 'Scheduled' | 'Unclosed'; attendee_count: number; invited_count: number;
}

interface PlanDetail extends TrainingPlan, PlanSummary {
    sessions: PlanSession[];
    participants: Participant[];
    self_registered_outside: Participant[]; // self-registered attendees who aren't in the target audience
}

// Saving a plan auto-links matching sessions that had no plan yet (see autoLinkTrainingPlanSessions).
interface SavedPlan extends TrainingPlan { auto_linked_sessions: number }

interface CandidateSession { id: number; title: string; date: string; time: string; host: string; is_closed: number; suggested: boolean }

interface AudienceOptions { branches: string[]; organizations: string[]; positions: string[]; job_levels: string[]; status_joins: string[] }

const CATEGORY_OPTIONS = ['Behavioral', 'Core', 'Technical/Functional', 'Managerial'];
// Branch is set on the plan itself (TrainingPlan.branches), not as an audience criterion.
const AUDIENCE_LIST_KEYS = ['organizations', 'positions', 'job_levels', 'status_joins'] as const;
const EMPTY_AUDIENCE: TrainingPlanAudience = {
    mode: 'rule', joined_in_period: false, branches: [], organizations: [], positions: [], job_levels: [], status_joins: [], include_ids: [], exclude_ids: [],
};

// --- Helpers ---
const apiJson = async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const res = await fetch(`${API_BASE_URL}${path}`, {
        ...init,
        headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    return res.json();
};

const shortBranch = (b?: string | null) => (b ? b.replace(/^PT\.?\s*Media Antar Nusa\s*-\s*/i, '').trim() : '-');
const branchLabel = (branches: string[] | undefined, t: (k: string) => string) => (branches && branches.length ? branches.map(shortBranch).join(', ') : t('form.allBranches'));
const pct = (v: number | null | undefined) => (v === null || v === undefined ? '-' : `${Number(v).toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`);
const ymOf = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}`;

// Label for a 'YYYY-MM' month. The date is mid-month in UTC and formatted in UTC, so the device's
// time zone (or a wrong one set on the laptop) can never shift it into the previous month.
const monthLabel = (ym: string, opts: Intl.DateTimeFormatOptions) =>
    new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 15)).toLocaleString('id-ID', { ...opts, timeZone: 'UTC' });

const monthsBetween = (start: string, end: string): string[] => {
    if (!/^\d{4}-\d{2}/.test(start) || !/^\d{4}-\d{2}/.test(end) || end < start) return [];
    const out: string[] = [];
    let y = Number(start.slice(0, 4));
    let m = Number(start.slice(5, 7));
    const endYm = end.slice(0, 7);
    while (ymOf(y, m) <= endYm && out.length < 60) {
        out.push(ymOf(y, m));
        m++;
        if (m > 12) { m = 1; y++; }
    }
    return out;
};

const cellTone = (s: MonthStat | undefined, ym: string, currentYm: string) => {
    if (!s || (s.planned === 0 && s.realized === 0 && s.scheduled === 0 && s.unclosed === 0)) return 'text-slate-300';
    if (s.planned > 0 && s.realized >= s.planned) return 'bg-emerald-50 text-emerald-700';
    if (s.planned === 0) return 'bg-sky-50 text-sky-700'; // realized without a plan for that month
    if (ym < currentYm) return 'bg-rose-50 text-rose-700';
    return 'bg-amber-50 text-amber-700';
};

const ProgressBar = ({ value, tone }: { value: number | null; tone: 'indigo' | 'emerald' }) => (
    <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
        <div className={`h-full rounded-full ${tone === 'indigo' ? 'bg-indigo-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min(100, Math.max(0, value || 0))}%` }} />
    </div>
);

// Chips + a dropdown to add more values; used for each audience criterion.
const ChipSelect = ({ label, options, value, onChange, placeholder, format }: {
    label: string; options: string[]; value: string[]; onChange: (v: string[]) => void; placeholder: string; format?: (v: string) => string;
}) => (
    <div>
        <label className="block text-xs font-bold text-slate-500 uppercase mb-1.5">{label}</label>
        <div className="relative">
            <select
                value=""
                onChange={e => e.target.value && onChange([...value, e.target.value])}
                className="w-full pl-3 pr-8 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-600 outline-none focus:ring-2 focus:ring-indigo-500 appearance-none"
            >
                <option value="">{placeholder}</option>
                {options.filter(o => !value.includes(o)).map(o => <option key={o} value={o}>{format ? format(o) : o}</option>)}
            </select>
            <ChevronDown size={14} className="absolute right-3 top-3 text-slate-400 pointer-events-none" />
        </div>
        {value.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-2">
                {value.map(v => (
                    <span key={v} className="bg-indigo-50 text-indigo-700 px-2 py-1 rounded-lg text-xs font-semibold flex items-center gap-1">
                        {format ? format(v) : v}
                        <button type="button" onClick={() => onChange(value.filter(x => x !== v))} className="hover:text-indigo-900"><X size={12} /></button>
                    </span>
                ))}
            </div>
        )}
    </div>
);

// Search active employees and add them to a list (manual include / exclude).
const EmployeePicker = ({ label, employees, value, onChange, placeholder, tone }: {
    label: string; employees: Employee[]; value: string[]; onChange: (v: string[]) => void; placeholder: string; tone: 'indigo' | 'rose';
}) => {
    const [q, setQ] = useState('');
    const matches = q.trim().length < 2 ? [] : employees.filter(e =>
        e.active_status !== 'Resign' && !value.includes(e.id_employee) &&
        (e.full_name?.toLowerCase().includes(q.toLowerCase()) || e.id_employee?.includes(q))
    ).slice(0, 8);
    const chip = tone === 'indigo' ? 'bg-indigo-50 text-indigo-700' : 'bg-rose-50 text-rose-700';
    return (
        <div>
            <label className="block text-xs font-bold text-slate-500 uppercase mb-1.5">{label}</label>
            <div className="relative">
                <input value={q} onChange={e => setQ(e.target.value)} placeholder={placeholder}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm outline-none focus:ring-2 focus:ring-indigo-500" />
                {matches.length > 0 && (
                    <div className="absolute z-50 w-full mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-56 overflow-y-auto">
                        {matches.map(e => (
                            <button key={e.id_employee} type="button" onClick={() => { onChange([...value, e.id_employee]); setQ(''); }}
                                className="w-full text-left px-3 py-2 hover:bg-slate-50 text-sm border-b border-slate-50 last:border-none">
                                <span className="font-semibold text-slate-700">{e.full_name}</span>
                                <span className="block text-[10px] text-slate-400">{e.id_employee} • {shortBranch(e.branch_name)} • {e.organization_name}</span>
                            </button>
                        ))}
                    </div>
                )}
            </div>
            {value.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                    {value.map(id => (
                        <span key={id} className={`${chip} px-2 py-1 rounded-lg text-xs font-semibold flex items-center gap-1`}>
                            {employees.find(e => e.id_employee === id)?.full_name || id}
                            <button type="button" onClick={() => onChange(value.filter(x => x !== id))}><X size={12} /></button>
                        </span>
                    ))}
                </div>
            )}
        </div>
    );
};

// --- Plan form (create / edit) ---
const PlanFormModal = ({ plan, employees, options, onClose, onSaved }: {
    plan: TrainingPlan | null; employees: Employee[]; options: AudienceOptions | null; onClose: () => void; onSaved: (p: SavedPlan) => void;
}) => {
    const { t } = useTranslation('trainingPlan');
    const year = new Date().getFullYear();
    const [form, setForm] = useState<Omit<TrainingPlan, 'id'>>(() => plan ? { ...plan, audience: { ...EMPTY_AUDIENCE, ...plan.audience } } : {
        title: '', trainers: [], competency_type: '', branches: [], target_label: '', audience: { ...EMPTY_AUDIENCE }, schedule_note: '',
        schedule_rules: [{ weekday: 1, week: 0, start_time: '', end_time: '' }],
        period_start: `${year}-01-01`, period_end: `${year}-12-31`, monthly_targets: {}, competency_tags: [],
    });
    const [trainerInput, setTrainerInput] = useState('');
    const [preview, setPreview] = useState<{ count: number; employees: { id_employee: string; full_name: string; branch_name: string }[] } | null>(null);
    const [previewLoading, setPreviewLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    const months = monthsBetween(form.period_start, form.period_end);
    const setAudience = (patch: Partial<TrainingPlanAudience>) => setForm(f => ({ ...f, audience: { ...f.audience, ...patch } }));
    const plannedByMonth = computeMonthlyTargets(form.schedule_rules, form.period_start, form.period_end);
    const totalPlanned = months.reduce((s, ym) => s + (plannedByMonth[ym] || 0), 0);
    const setRule = (i: number, patch: Partial<ScheduleRule>) => setForm(f => ({ ...f, schedule_rules: f.schedule_rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) }));

    // Live preview of who the audience resolves to (debounced).
    useEffect(() => {
        const timer = setTimeout(() => {
            setPreviewLoading(true);
            apiJson<{ count: number; employees: { id_employee: string; full_name: string; branch_name: string }[] }>('/api/training-plans/audience-preview', {
                method: 'POST', body: JSON.stringify({ audience: form.audience, branches: form.branches, period_start: form.period_start, period_end: form.period_end }),
            }).then(setPreview).catch(() => setPreview(null)).finally(() => setPreviewLoading(false));
        }, 400);
        return () => clearTimeout(timer);
    }, [form.audience, form.branches, form.period_start, form.period_end]);

    const addTrainer = () => {
        const v = trainerInput.trim();
        if (v && !form.trainers.includes(v)) setForm(f => ({ ...f, trainers: [...f.trainers, v] }));
        setTrainerInput('');
    };

    const save = async () => {
        setError('');
        if (!form.title.trim()) { setError(t('form.errorTitle')); return; }
        if (months.length === 0) { setError(t('form.errorPeriod')); return; }
        if (form.schedule_rules.length === 0) { setError(t('form.errorSchedule')); return; }
        setSaving(true);
        try {
            const body = JSON.stringify({ ...form, trainers: trainerInput.trim() ? [...form.trainers, trainerInput.trim()] : form.trainers });
            const saved = plan
                ? await apiJson<SavedPlan>(`/api/training-plans/${plan.id}`, { method: 'PUT', body })
                : await apiJson<SavedPlan>('/api/training-plans', { method: 'POST', body });
            onSaved(saved);
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setSaving(false);
        }
    };

    const weekdays = t('form.weekdays', { returnObjects: true }) as string[];
    const input = 'w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm outline-none focus:ring-2 focus:ring-indigo-500';

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={onClose}>
            <div className="bg-white rounded-3xl shadow-xl w-full max-w-4xl max-h-[92vh] flex flex-col" onClick={e => e.stopPropagation()}>
                <div className="flex items-center justify-between p-6 border-b border-slate-100">
                    <h3 className="text-lg font-black text-slate-800">{plan ? t('form.editTitle') : t('form.createTitle')}</h3>
                    <button onClick={onClose} className="p-2 rounded-xl text-slate-400 hover:bg-slate-100"><X size={18} /></button>
                </div>

                <div className="overflow-y-auto p-6 space-y-6">
                    {/* Program */}
                    <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="md:col-span-2">
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1.5">{t('form.title')} *</label>
                            <input className={input} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder={t('form.titlePlaceholder')} />
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1.5">{t('form.trainers')}</label>
                            <div className="flex gap-2">
                                <input className={input} value={trainerInput} onChange={e => setTrainerInput(e.target.value)} placeholder={t('form.trainersPlaceholder')}
                                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTrainer(); } }} list="training-plan-trainers" />
                                <datalist id="training-plan-trainers">
                                    {employees.filter(e => e.active_status !== 'Resign').map(e => <option key={e.id_employee} value={e.full_name} />)}
                                </datalist>
                                <button type="button" onClick={addTrainer} className="px-3 rounded-xl bg-slate-100 text-slate-600 hover:bg-slate-200"><Plus size={16} /></button>
                            </div>
                            {form.trainers.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 mt-2">
                                    {form.trainers.map(tr => (
                                        <span key={tr} className="bg-slate-100 text-slate-700 px-2 py-1 rounded-lg text-xs font-semibold flex items-center gap-1">
                                            {tr}<button type="button" onClick={() => setForm(f => ({ ...f, trainers: f.trainers.filter(x => x !== tr) }))}><X size={12} /></button>
                                        </span>
                                    ))}
                                </div>
                            )}
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1.5">{t('form.category')}</label>
                            <select className={input} value={form.competency_type} onChange={e => setForm({ ...form, competency_type: e.target.value })}>
                                <option value="">{t('form.categoryPlaceholder')}</option>
                                {CATEGORY_OPTIONS.map(c => <option key={c} value={c}>{t(`categories.${c}`)}</option>)}
                            </select>
                        </div>
                        <div className="md:col-span-2">
                            <CompetencyTagPicker value={form.competency_tags || []} onChange={names => setForm(f => ({ ...f, competency_tags: names }))} />
                        </div>
                        <div className="md:col-span-2">
                            <ChipSelect label={t('form.branches')} options={options?.branches || []} value={form.branches}
                                onChange={v => setForm(f => ({ ...f, branches: v }))} placeholder={t('form.allBranches')} format={shortBranch} />
                            <p className="text-xs text-slate-400 mt-1">{form.branches.length === 0 ? t('form.branchesAllHint') : t('form.branchesHint')}</p>
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1.5">{t('form.periodStart')} *</label>
                            <input type="date" className={input} value={form.period_start} onChange={e => setForm({ ...form, period_start: e.target.value })} />
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1.5">{t('form.periodEnd')} *</label>
                            <input type="date" className={input} value={form.period_end} onChange={e => setForm({ ...form, period_end: e.target.value })} />
                        </div>
                    </section>

                    {/* Schedule pattern -> planned sessions per month (computed, read-only) */}
                    <section className="space-y-3">
                        <div>
                            <h4 className="text-sm font-black text-slate-700">{t('form.scheduleTitle')}</h4>
                            <p className="text-xs text-slate-400">{t('form.scheduleHint')}</p>
                        </div>
                        <div className="space-y-2">
                            {form.schedule_rules.map((r, i) => (
                                <div key={i} className="flex flex-wrap items-center gap-2 bg-slate-50 p-2 rounded-2xl">
                                    <select className="px-2 py-2 rounded-lg border border-slate-200 text-sm bg-white" value={r.week} onChange={e => setRule(i, { week: Number(e.target.value) })}>
                                        <option value={0}>{t('form.everyWeek')}</option>
                                        {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{t('form.nthWeek', { n })}</option>)}
                                        <option value={-1}>{t('form.lastWeek')}</option>
                                    </select>
                                    <select className="px-2 py-2 rounded-lg border border-slate-200 text-sm bg-white" value={r.weekday} onChange={e => setRule(i, { weekday: Number(e.target.value) })}>
                                        {weekdays.map((w, wi) => <option key={w} value={wi}>{w}</option>)}
                                    </select>
                                    <span className="text-xs text-slate-400 pl-1">{t('form.timeLabel')}</span>
                                    <input type="time" className="px-2 py-1.5 rounded-lg border border-slate-200 text-sm bg-white" value={r.start_time} onChange={e => setRule(i, { start_time: e.target.value })} />
                                    <span className="text-slate-300">-</span>
                                    <input type="time" className="px-2 py-1.5 rounded-lg border border-slate-200 text-sm bg-white" value={r.end_time} onChange={e => setRule(i, { end_time: e.target.value })} />
                                    {form.schedule_rules.length > 1 && (
                                        <button type="button" onClick={() => setForm(f => ({ ...f, schedule_rules: f.schedule_rules.filter((_, j) => j !== i) }))}
                                            className="ml-auto p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50" title={t('form.removeDay')}><X size={14} /></button>
                                    )}
                                </div>
                            ))}
                            <button type="button" onClick={() => setForm(f => ({ ...f, schedule_rules: [...f.schedule_rules, { weekday: 1, week: 0, start_time: '', end_time: '' }] }))}
                                className="px-3 py-1.5 rounded-lg text-xs font-bold text-indigo-600 hover:bg-indigo-50 flex items-center gap-1"><Plus size={14} /> {t('form.addDay')}</button>
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1.5">{t('form.scheduleNote')}</label>
                            <input className={input} value={form.schedule_note} onChange={e => setForm({ ...form, schedule_note: e.target.value })} placeholder={t('form.scheduleNotePlaceholder')} />
                        </div>
                        <div>
                            <p className="text-xs font-bold text-slate-500 uppercase mb-1.5">{t('form.plannedTitle')} <span className="normal-case font-semibold text-slate-400">• {t('form.plannedHint', { total: totalPlanned })}</span></p>
                            <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-12 gap-1.5">
                                {months.map(ym => (
                                    <div key={ym} className="bg-indigo-50/60 rounded-xl p-2 text-center">
                                        <span className="block text-[10px] font-black uppercase text-slate-400">{monthLabel(ym, { month: 'short', year: '2-digit' })}</span>
                                        <span className="block text-base font-black text-indigo-700">{plannedByMonth[ym] || 0}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </section>

                    {/* Target audience */}
                    <section className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                                <h4 className="text-sm font-black text-slate-700">{t('form.audienceTitle')}</h4>
                                <p className="text-xs text-slate-400">{t('form.audienceHint')}</p>
                            </div>
                            <div className="flex bg-slate-100 p-1 rounded-xl">
                                {(['rule', 'manual'] as const).map(mode => (
                                    <button key={mode} type="button" onClick={() => setAudience({ mode })}
                                        className={`px-3 py-1.5 text-xs font-bold rounded-lg ${form.audience.mode === mode ? 'bg-white text-indigo-600 shadow' : 'text-slate-500'}`}>
                                        {t(`form.mode_${mode}`)}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1.5">{t('form.targetLabel')}</label>
                            <input className={input} value={form.target_label} onChange={e => setForm({ ...form, target_label: e.target.value })} placeholder={t('form.targetLabelPlaceholder')} />
                        </div>
                        {form.audience.mode === 'rule' && (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50/60 border border-slate-100 rounded-2xl p-4">
                                {AUDIENCE_LIST_KEYS.map(key => (
                                    <ChipSelect key={key} label={t(`form.criteria.${key}`)} options={options?.[key] || []}
                                        value={form.audience[key]} onChange={v => setAudience({ [key]: v })} placeholder={t('form.criteriaAny')}
                                        />
                                ))}
                                <label className="flex items-start gap-2 text-sm text-slate-600 md:pt-6 cursor-pointer">
                                    <input type="checkbox" className="mt-1" checked={form.audience.joined_in_period} onChange={e => setAudience({ joined_in_period: e.target.checked })} />
                                    <span><b>{t('form.joinedInPeriod')}</b><br /><span className="text-xs text-slate-400">{t('form.joinedInPeriodHint')}</span></span>
                                </label>
                                <p className="md:col-span-2 text-xs text-slate-400">{t('form.ruleHint')}</p>
                            </div>
                        )}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <EmployeePicker label={t('form.includeIds')} employees={employees} value={form.audience.include_ids} tone="indigo"
                                onChange={v => setAudience({ include_ids: v, exclude_ids: form.audience.exclude_ids.filter(x => !v.includes(x)) })} placeholder={t('form.searchEmployee')} />
                            {form.audience.mode === 'rule' && (
                                <EmployeePicker label={t('form.excludeIds')} employees={employees} value={form.audience.exclude_ids} tone="rose"
                                    onChange={v => setAudience({ exclude_ids: v, include_ids: form.audience.include_ids.filter(x => !v.includes(x)) })} placeholder={t('form.searchEmployee')} />
                            )}
                        </div>
                        <div className="bg-indigo-50/60 border border-indigo-100 rounded-2xl p-4">
                            <p className="text-sm font-bold text-indigo-700 flex items-center gap-2">
                                <Users size={16} /> {previewLoading ? t('form.previewLoading') : t('form.previewCount', { count: preview?.count ?? 0 })}
                            </p>
                            {preview && preview.employees.length > 0 && (
                                <p className="text-xs text-indigo-500 mt-1 line-clamp-2">
                                    {preview.employees.slice(0, 12).map(e => e.full_name).join(', ')}{preview.count > 12 ? ` ${t('form.previewMore', { count: preview.count - 12 })}` : ''}
                                </p>
                            )}
                        </div>
                    </section>
                </div>

                <div className="flex items-center justify-between gap-3 p-6 border-t border-slate-100">
                    <p className="text-sm text-rose-600">{error}</p>
                    <div className="flex gap-2">
                        <button onClick={onClose} className="px-5 py-2.5 rounded-xl text-sm font-bold text-slate-500 hover:bg-slate-100">{t('form.cancel')}</button>
                        <button onClick={save} disabled={saving} className="px-5 py-2.5 rounded-xl text-sm font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50">
                            {saving ? t('form.saving') : t('form.save')}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

// --- Plan detail (monthly, sessions, participants) ---
const PlanDetailModal = ({ planId, onClose, onEdit, onChanged }: {
    planId: number; onClose: () => void; onEdit: (p: TrainingPlan) => void; onChanged: () => void;
}) => {
    const { t } = useTranslation('trainingPlan');
    const [detail, setDetail] = useState<PlanDetail | null>(null);
    const [error, setError] = useState('');
    const [tab, setTab] = useState<'participants' | 'sessions' | 'monthly'>('participants');
    const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'outstanding' | 'self'>('outstanding');
    const [branchFilter, setBranchFilter] = useState('');
    const [search, setSearch] = useState('');
    const [candidates, setCandidates] = useState<CandidateSession[] | null>(null);
    const [selected, setSelected] = useState<number[]>([]);
    const [busy, setBusy] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);
    // "Attended before" panel: paste or upload NIKs / names from last year's records.
    const [priorOpen, setPriorOpen] = useState(false);
    const [priorText, setPriorText] = useState('');
    const [priorNote, setPriorNote] = useState('');
    const [priorResult, setPriorResult] = useState<{ marked: number; outside_target: number; not_found: string[] } | null>(null);

    const load = useCallback(() => {
        apiJson<PlanDetail>(`/api/training-plans/${planId}`).then(setDetail).catch(err => setError(err.message));
    }, [planId]);
    useEffect(() => { load(); }, [load]);

    const linkSessions = async (add: number[], remove: number[]) => {
        setBusy(true);
        try {
            await apiJson(`/api/training-plans/${planId}/sessions`, { method: 'PUT', body: JSON.stringify({ add, remove }) });
            setCandidates(null);
            setSelected([]);
            load();
            onChanged();
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setBusy(false);
        }
    };

    const openCandidates = async () => {
        try {
            const rows = await apiJson<CandidateSession[]>(`/api/training-plans/${planId}/candidate-sessions`);
            setCandidates(rows);
            setSelected(rows.filter(r => r.suggested).map(r => r.id));
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        }
    };

    const priorLabel = (note?: string) => (note ? t('detail.priorWithNote', { note }) : t('detail.prior'));

    const openPrior = () => {
        setPriorOpen(true);
        setPriorResult(null);
        setPriorNote(prev => prev || (detail ? String(Number(detail.period_start.slice(0, 4)) - 1) : ''));
    };

    // Every non-empty cell of the first sheet becomes one line (NIK or name).
    const readPriorFile = async (file: File) => {
        try {
            const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
            const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false });
            const values = rows.flat().map(v => String(v ?? '').trim()).filter(Boolean);
            setPriorText(prev => [prev.trim(), ...values].filter(Boolean).join('\n'));
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        }
    };

    const savePrior = async (entries: string[], remove: string[] = []) => {
        setBusy(true);
        try {
            const result = await apiJson<{ marked: number; outside_target: number; not_found: string[] }>(`/api/training-plans/${planId}/prior-completions`, {
                method: 'PUT', body: JSON.stringify({ entries, note: priorNote.trim(), remove }),
            });
            if (entries.length > 0) { setPriorResult(result); setPriorText(''); }
            load();
            onChanged();
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setBusy(false);
        }
    };

    const deletePlan = async () => {
        setBusy(true);
        try {
            await apiJson(`/api/training-plans/${planId}`, { method: 'DELETE' });
            onChanged();
            onClose();
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
            setBusy(false);
        }
    };

    // "Daftar sendiri" also lists self-registered attendees outside the target (they don't count
    // toward completion, but HR sees who joined on their own).
    const participants = useMemo(() => [
        ...(detail?.participants || []),
        ...(statusFilter === 'self' ? (detail?.self_registered_outside || []).map(p => ({ ...p, outside_target: true })) : []),
    ].filter(p =>
        (statusFilter === 'all' || (statusFilter === 'self' ? !!p.attended?.self_registered : statusFilter === 'completed' ? !!p.attended : !p.attended)) &&
        (!branchFilter || p.branch_name === branchFilter) &&
        (!search || p.full_name.toLowerCase().includes(search.toLowerCase()) || p.id_employee.includes(search))
    ), [detail, statusFilter, branchFilter, search]);

    const exportParticipants = () => {
        if (!detail) return;
        const rows = participants.map((p, i) => ({
            [t('excel.no')]: i + 1,
            [t('excel.employeeId')]: p.id_employee,
            [t('excel.name')]: p.full_name,
            [t('excel.branch')]: shortBranch(p.branch_name),
            [t('excel.unit')]: p.organization_name || '-',
            [t('excel.position')]: p.job_position || '-',
            [t('excel.joinDate')]: p.join_date || '-',
            [t('excel.status')]: p.attended ? t('detail.completed') : t('detail.outstanding'),
            [t('excel.attendedDate')]: p.attended?.date || '-',
            [t('excel.joinedVia')]: !p.attended ? '-' : p.attended.prior ? priorLabel(p.attended.prior_note) : p.attended.self_registered ? t('detail.selfRegistered') : t('detail.targeted'),
            [t('excel.inTarget')]: p.outside_target ? t('detail.no') : t('detail.yes'),
        }));
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), t('excel.participantsSheet'));
        XLSX.writeFile(wb, `${detail.title.replace(/[\\/:*?"<>|]+/g, ' ').trim()} - ${t('excel.participantsSheet')}.xlsx`);
    };

    const statusBadge = (s: PlanSession['status']) => ({
        Done: 'bg-emerald-50 text-emerald-700', Scheduled: 'bg-sky-50 text-sky-700', Unclosed: 'bg-amber-50 text-amber-700',
    }[s]);

    const tabBtn = (key: typeof tab, label: string) => (
        <button onClick={() => setTab(key)} className={`px-4 py-2 text-xs font-black uppercase tracking-wider rounded-xl ${tab === key ? 'bg-white text-indigo-600 shadow' : 'text-slate-500'}`}>{label}</button>
    );

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={onClose}>
            <div className="bg-white rounded-3xl shadow-xl w-full max-w-5xl max-h-[92vh] flex flex-col" onClick={e => e.stopPropagation()}>
                {!detail ? (
                    <div className="p-12 text-center text-slate-400">{error || t('loading')}</div>
                ) : (
                    <>
                        <div className="p-6 border-b border-slate-100 space-y-4">
                            <div className="flex items-start justify-between gap-4">
                                <div className="min-w-0">
                                    <h3 className="text-xl font-black text-slate-800">{detail.title}</h3>
                                    <p className="text-sm text-slate-500">
                                        {[detail.trainers.join(', '), detail.competency_type && t(`categories.${detail.competency_type}`), branchLabel(detail.branches, t), detail.target_label, scheduleLabel(detail, t)].filter(Boolean).join(' • ')}
                                    </p>
                                    <p className="text-xs text-slate-400 mt-0.5">{t('detail.period', { start: detail.period_start, end: detail.period_end })}</p>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                    <button onClick={() => onEdit(detail)} className="p-2 rounded-xl text-slate-500 hover:bg-slate-100" title={t('detail.edit')}><Pencil size={16} /></button>
                                    {confirmDelete ? (
                                        <button onClick={deletePlan} disabled={busy} className="px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold">{t('detail.confirmDelete')}</button>
                                    ) : (
                                        <button onClick={() => setConfirmDelete(true)} className="p-2 rounded-xl text-rose-500 hover:bg-rose-50" title={t('detail.delete')}><Trash2 size={16} /></button>
                                    )}
                                    <button onClick={onClose} className="p-2 rounded-xl text-slate-400 hover:bg-slate-100"><X size={18} /></button>
                                </div>
                            </div>
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                <div className="bg-slate-50 rounded-2xl p-3">
                                    <p className="text-[10px] font-black uppercase text-slate-400">{t('stats.sessions')}</p>
                                    <p className="text-lg font-black text-slate-800">{detail.totals.realized} / {detail.totals.planned}</p>
                                    <ProgressBar value={detail.session_achievement} tone="indigo" />
                                    <p className="text-xs text-slate-500 mt-1">{t('stats.sessionAchievement')}: <b>{pct(detail.session_achievement)}</b></p>
                                </div>
                                <div className="bg-slate-50 rounded-2xl p-3">
                                    <p className="text-[10px] font-black uppercase text-slate-400">{t('stats.participants')}</p>
                                    <p className="text-lg font-black text-slate-800">{detail.completed_participants} / {detail.target_participants}</p>
                                    <ProgressBar value={detail.participant_completion} tone="emerald" />
                                    <p className="text-xs text-slate-500 mt-1">{t('stats.participantCompletion')}: <b>{pct(detail.participant_completion)}</b></p>
                                    {detail.completed_prior > 0 && <p className="text-xs text-teal-700">{t('stats.includesPrior', { count: detail.completed_prior })}</p>}
                                </div>
                                <div className="bg-rose-50 rounded-2xl p-3">
                                    <p className="text-[10px] font-black uppercase text-rose-400">{t('stats.outstanding')}</p>
                                    <p className="text-lg font-black text-rose-700">{detail.outstanding_participants}</p>
                                    <p className="text-xs text-rose-500">{t('stats.outstandingHint')}</p>
                                </div>
                                <div className="bg-slate-50 rounded-2xl p-3">
                                    <p className="text-[10px] font-black uppercase text-slate-400">{t('stats.joinedVia')}</p>
                                    <p className="text-sm text-slate-700 mt-1"><b className="text-lg font-black text-slate-800">{detail.attendees_targeted}</b> {t('stats.targeted')}</p>
                                    <p className="text-sm text-slate-700"><b className="text-lg font-black text-violet-700">{detail.attendees_self_registered}</b> {t('stats.selfRegistered')}</p>
                                    {detail.self_registered_outside.length > 0 && (
                                        <p className="text-xs text-slate-500">{t('stats.selfOutsideHint', { count: detail.self_registered_outside.length })}</p>
                                    )}
                                </div>
                            </div>
                            <div className="flex bg-slate-100 p-1 rounded-2xl w-fit">
                                {tabBtn('participants', t('detail.tabParticipants'))}
                                {tabBtn('sessions', t('detail.tabSessions', { count: detail.sessions.length }))}
                                {tabBtn('monthly', t('detail.tabMonthly'))}
                            </div>
                            {error && <p className="text-sm text-rose-600">{error}</p>}
                        </div>

                        <div className="overflow-y-auto p-6">
                            {tab === 'participants' && (
                                <div className="space-y-4">
                                    <div className="flex flex-wrap gap-2">
                                        {detail.branch_stats.map(b => (
                                            <button key={b.branch} onClick={() => setBranchFilter(branchFilter === b.branch ? '' : b.branch)}
                                                className={`px-3 py-2 rounded-xl border text-left ${branchFilter === b.branch ? 'border-indigo-400 bg-indigo-50' : 'border-slate-100 bg-white'}`}>
                                                <span className="block text-xs font-bold text-slate-700">{shortBranch(b.branch)}</span>
                                                <span className="block text-[11px] text-slate-500">{b.completed}/{b.target} • {pct(b.target ? Math.round(b.completed / b.target * 1000) / 10 : null)}</span>
                                            </button>
                                        ))}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <div className="flex bg-slate-100 p-1 rounded-xl">
                                            {(['outstanding', 'completed', 'self', 'all'] as const).map(s => (
                                                <button key={s} onClick={() => setStatusFilter(s)} className={`px-3 py-1.5 text-xs font-bold rounded-lg ${statusFilter === s ? 'bg-white text-indigo-600 shadow' : 'text-slate-500'}`}>
                                                    {t(`detail.filter_${s}`)}
                                                </button>
                                            ))}
                                        </div>
                                        <div className="relative flex-1 min-w-[200px]">
                                            <Search size={14} className="absolute left-3 top-2.5 text-slate-300" />
                                            <input value={search} onChange={e => setSearch(e.target.value)} placeholder={t('detail.searchParticipant')}
                                                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:ring-2 focus:ring-indigo-500" />
                                        </div>
                                        <button onClick={openPrior} className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:border-teal-500 hover:text-teal-600 flex items-center gap-1.5">
                                            <History size={14} /> {t('detail.markPrior')}
                                        </button>
                                        <button onClick={exportParticipants} className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:border-emerald-500 hover:text-emerald-600 flex items-center gap-1.5">
                                            <Download size={14} /> {t('detail.exportParticipants')}
                                        </button>
                                    </div>
                                    {priorOpen && (
                                        <div className="border border-teal-100 bg-teal-50/40 rounded-2xl p-4 space-y-3">
                                            <div className="flex items-start justify-between gap-3">
                                                <div>
                                                    <p className="text-sm font-bold text-teal-800">{t('detail.priorTitle')}</p>
                                                    <p className="text-xs text-slate-500">{t('detail.priorHint')}</p>
                                                </div>
                                                <button onClick={() => setPriorOpen(false)} className="p-1 rounded-lg text-slate-400 hover:bg-white"><X size={16} /></button>
                                            </div>
                                            <textarea value={priorText} onChange={e => setPriorText(e.target.value)} rows={5} placeholder={t('detail.priorPlaceholder')}
                                                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:ring-2 focus:ring-teal-500 bg-white" />
                                            <div className="flex flex-wrap items-center gap-2">
                                                <label className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-600 hover:border-teal-500 cursor-pointer flex items-center gap-1.5">
                                                    <Download size={14} className="rotate-180" /> {t('detail.priorUpload')}
                                                    <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) readPriorFile(f); e.target.value = ''; }} />
                                                </label>
                                                <label className="flex items-center gap-2 text-xs font-bold text-slate-500">
                                                    {t('detail.priorNote')}
                                                    <input value={priorNote} onChange={e => setPriorNote(e.target.value)} maxLength={50}
                                                        className="w-24 px-2 py-1.5 rounded-lg border border-slate-200 text-sm text-slate-700 bg-white outline-none focus:ring-2 focus:ring-teal-500" />
                                                </label>
                                                <span className="text-xs text-slate-400">{t('detail.priorPreview', { label: priorLabel(priorNote.trim()) })}</span>
                                                <button onClick={() => savePrior(priorText.split(/[\n,;\t]+/).map(v => v.trim()).filter(Boolean))}
                                                    disabled={busy || !priorText.trim()}
                                                    className="ml-auto px-4 py-2 rounded-xl bg-teal-600 text-white text-xs font-bold disabled:opacity-50">{t('detail.priorSave')}</button>
                                            </div>
                                            {priorResult && (
                                                <div className="text-xs space-y-1">
                                                    <p className="text-teal-700 font-bold">{t('detail.priorMarked', { count: priorResult.marked })}{priorResult.outside_target > 0 ? ` ${t('detail.priorOutside', { count: priorResult.outside_target })}` : ''}</p>
                                                    {priorResult.not_found.length > 0 && (
                                                        <p className="text-rose-600">{t('detail.priorNotFound', { count: priorResult.not_found.length })} <span className="font-mono">{priorResult.not_found.slice(0, 30).join(', ')}{priorResult.not_found.length > 30 ? ' …' : ''}</span></p>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                    <div className="border border-slate-100 rounded-2xl overflow-hidden">
                                        <table className="w-full text-sm">
                                            <thead className="bg-slate-50 text-[10px] font-black uppercase text-slate-400 tracking-wider">
                                                <tr>
                                                    <th className="px-4 py-3 text-left">{t('excel.name')}</th>
                                                    <th className="px-4 py-3 text-left">{t('excel.branch')}</th>
                                                    <th className="px-4 py-3 text-left">{t('excel.unit')}</th>
                                                    <th className="px-4 py-3 text-left">{t('excel.status')}</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {participants.length === 0 ? (
                                                    <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-400 italic">{t('detail.noParticipants')}</td></tr>
                                                ) : participants.map(p => (
                                                    <tr key={p.id_employee} className="border-t border-slate-50">
                                                        <td className="px-4 py-2.5">
                                                            <span className="font-semibold text-slate-700">{p.full_name}</span>
                                                            <span className="block text-[11px] text-slate-400">{p.id_employee}{p.job_position ? ` • ${p.job_position}` : ''}</span>
                                                        </td>
                                                        <td className="px-4 py-2.5 text-slate-600">{shortBranch(p.branch_name)}</td>
                                                        <td className="px-4 py-2.5 text-slate-600">{p.organization_name || '-'}</td>
                                                        <td className="px-4 py-2.5">
                                                            {p.attended ? (
                                                                <span className="flex flex-wrap items-center gap-1.5">
                                                                    {p.attended.prior ? (
                                                                        <span className="text-[10px] font-black uppercase text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded flex items-center gap-1">
                                                                            <History size={12} /> {priorLabel(p.attended.prior_note)}
                                                                            <button onClick={() => savePrior([], [p.id_employee])} disabled={busy} title={t('detail.priorRemove')} className="ml-0.5 text-teal-500 hover:text-rose-600"><X size={11} /></button>
                                                                        </span>
                                                                    ) : (
                                                                        <span className="text-emerald-600 text-xs font-bold flex items-center gap-1"><CheckCircle2 size={14} /> {p.attended.date}</span>
                                                                    )}
                                                                    {p.attended.self_registered && <span className="text-[10px] font-black uppercase text-violet-700 bg-violet-50 px-1.5 py-0.5 rounded">{t('detail.selfRegistered')}</span>}
                                                                    {p.outside_target && <span className="text-[10px] font-black uppercase text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">{t('detail.outsideTarget')}</span>}
                                                                </span>
                                                            ) : (
                                                                <span className="text-rose-600 text-xs font-bold">{t('detail.outstanding')}</span>
                                                            )}
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            )}

                            {tab === 'sessions' && (
                                <div className="space-y-4">
                                    {candidates === null ? (
                                        <div className="flex items-center justify-between gap-3">
                                            <p className="text-xs text-slate-400">{t('detail.sessionsHint')}</p>
                                            <button onClick={openCandidates} className="px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold flex items-center gap-1.5 shrink-0"><Link2 size={14} /> {t('detail.linkSessions')}</button>
                                        </div>
                                    ) : (
                                        <div className="border border-indigo-100 bg-indigo-50/40 rounded-2xl p-4 space-y-3">
                                            <div className="flex items-center justify-between gap-3">
                                                <p className="text-sm font-bold text-indigo-700">{t('detail.candidatesTitle', { count: candidates.length })}</p>
                                                <div className="flex gap-2">
                                                    <button onClick={() => setCandidates(null)} className="px-3 py-1.5 rounded-lg text-xs font-bold text-slate-500 hover:bg-white">{t('form.cancel')}</button>
                                                    <button onClick={() => linkSessions(selected, [])} disabled={busy || selected.length === 0} className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold disabled:opacity-50">
                                                        {t('detail.linkSelected', { count: selected.length })}
                                                    </button>
                                                </div>
                                            </div>
                                            <div className="max-h-72 overflow-y-auto space-y-1">
                                                {candidates.length === 0 && <p className="text-xs text-slate-400 italic">{t('detail.noCandidates')}</p>}
                                                {candidates.map(c => (
                                                    <label key={c.id} className="flex items-center gap-3 px-3 py-2 bg-white rounded-xl cursor-pointer">
                                                        <input type="checkbox" checked={selected.includes(c.id)} onChange={e => setSelected(e.target.checked ? [...selected, c.id] : selected.filter(x => x !== c.id))} />
                                                        <span className="text-xs text-slate-400 w-20 shrink-0">{c.date}</span>
                                                        <span className="text-sm text-slate-700 flex-1 truncate">{c.title}</span>
                                                        <span className="text-xs text-slate-400 truncate max-w-[160px]">{c.host}</span>
                                                        {c.suggested && <span className="text-[10px] font-black uppercase text-indigo-600 bg-indigo-100 px-1.5 py-0.5 rounded">{t('detail.suggested')}</span>}
                                                    </label>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                    <div className="border border-slate-100 rounded-2xl overflow-hidden">
                                        <table className="w-full text-sm">
                                            <thead className="bg-slate-50 text-[10px] font-black uppercase text-slate-400 tracking-wider">
                                                <tr>
                                                    <th className="px-4 py-3 text-left">{t('detail.colDate')}</th>
                                                    <th className="px-4 py-3 text-left">{t('detail.colSession')}</th>
                                                    <th className="px-4 py-3 text-left">{t('detail.colHost')}</th>
                                                    <th className="px-4 py-3 text-center">{t('detail.colAttendees')}</th>
                                                    <th className="px-4 py-3 text-center">{t('detail.colStatus')}</th>
                                                    <th className="px-4 py-3" />
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {detail.sessions.length === 0 ? (
                                                    <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400 italic">{t('detail.noSessions')}</td></tr>
                                                ) : detail.sessions.map(s => (
                                                    <tr key={s.id} className="border-t border-slate-50">
                                                        <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">{s.date}<span className="block text-[11px] text-slate-400">{s.time}</span></td>
                                                        <td className="px-4 py-2.5 text-slate-700 font-semibold">{s.title}</td>
                                                        <td className="px-4 py-2.5 text-slate-600">{s.host}</td>
                                                        <td className="px-4 py-2.5 text-center text-slate-600">{s.status === 'Done' ? s.attendee_count : `${s.invited_count} ${t('detail.invited')}`}</td>
                                                        <td className="px-4 py-2.5 text-center"><span className={`px-2 py-1 rounded-lg text-[11px] font-bold ${statusBadge(s.status)}`}>{t(`status.${s.status}`)}</span></td>
                                                        <td className="px-4 py-2.5 text-right">
                                                            <button onClick={() => linkSessions([], [s.id])} disabled={busy} className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50" title={t('detail.unlink')}><Unlink size={14} /></button>
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            )}

                            {tab === 'monthly' && (
                                <div className="border border-slate-100 rounded-2xl overflow-hidden">
                                    <table className="w-full text-sm">
                                        <thead className="bg-slate-50 text-[10px] font-black uppercase text-slate-400 tracking-wider">
                                            <tr>
                                                <th className="px-4 py-3 text-left">{t('detail.colMonth')}</th>
                                                <th className="px-4 py-3 text-center">{t('stats.planned')}</th>
                                                <th className="px-4 py-3 text-center">{t('stats.realized')}</th>
                                                <th className="px-4 py-3 text-center">{t('status.Scheduled')}</th>
                                                <th className="px-4 py-3 text-center">{t('status.Unclosed')}</th>
                                                <th className="px-4 py-3 text-center">{t('stats.sessionAchievement')}</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {Object.entries(detail.months).sort(([a], [b]) => a.localeCompare(b)).map(([ym, m]) => (
                                                <tr key={ym} className="border-t border-slate-50">
                                                    <td className="px-4 py-2.5 font-semibold text-slate-700">{monthLabel(ym, { month: 'long', year: 'numeric' })}</td>
                                                    <td className="px-4 py-2.5 text-center">{m.planned}</td>
                                                    <td className="px-4 py-2.5 text-center font-bold">{m.realized}</td>
                                                    <td className="px-4 py-2.5 text-center text-sky-600">{m.scheduled || '-'}</td>
                                                    <td className="px-4 py-2.5 text-center text-amber-600">{m.unclosed || '-'}</td>
                                                    <td className="px-4 py-2.5 text-center">{m.planned ? pct(Math.round(m.realized / m.planned * 1000) / 10) : '-'}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
};

// --- Main: Training Plan vs Realization report ---
// The "Buat Training Plan" button lives in the page header (TrainingInternalList), which opens the
// form through this handle.
export interface TrainingPlanManagerHandle { openCreate: () => void }

export default function TrainingPlanManager({ employees, ref }: { employees: Employee[]; ref?: Ref<TrainingPlanManagerHandle> }) {
    const { t } = useTranslation('trainingPlan');
    const now = new Date();
    const currentYm = ymOf(now.getFullYear(), now.getMonth() + 1);
    const [year, setYear] = useState(now.getFullYear());
    const [branch, setBranch] = useState('');
    const [category, setCategory] = useState('');
    const [search, setSearch] = useState('');
    const [report, setReport] = useState<ReportData | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [options, setOptions] = useState<AudienceOptions | null>(null);
    const [formPlan, setFormPlan] = useState<TrainingPlan | null | undefined>(undefined); // undefined = closed, null = new
    const [detailId, setDetailId] = useState<number | null>(null);
    const [notice, setNotice] = useState('');

    useImperativeHandle(ref, () => ({ openCreate: () => setFormPlan(null) }), []);

    useEffect(() => { apiJson<AudienceOptions>('/api/training-plans/options').then(setOptions).catch(() => setOptions(null)); }, []);

    const load = useCallback(() => {
        const params = new URLSearchParams({ year: String(year) });
        if (branch) params.set('branch', branch);
        if (category) params.set('competency_type', category);
        apiJson<ReportData>(`/api/training-plans/report?${params}`)
            .then(r => { setReport(r); setError(''); })
            .catch(err => setError(err.message))
            .finally(() => setLoading(false));
    }, [year, branch, category]);
    useEffect(() => { load(); }, [load]);

    const months = Array.from({ length: 12 }, (_, i) => ymOf(year, i + 1));
    const monthLabels = months.map(ym => monthLabel(ym, { month: 'short' }));
    const q = search.trim().toLowerCase();
    const rows = (report?.plans || []).filter(p => !q || p.title.toLowerCase().includes(q) || p.trainers.some(tr => tr.toLowerCase().includes(q)));

    const totals = rows.reduce((s, p) => ({
        planned: s.planned + p.totals.planned, realized: s.realized + p.totals.realized,
        target: s.target + p.target_participants, completed: s.completed + p.completed_participants,
    }), { planned: 0, realized: 0, target: 0, completed: 0 });
    const monthTotals = months.map(ym => rows.reduce((s, p) => ({
        planned: s.planned + (p.months[ym]?.planned || 0), realized: s.realized + (p.months[ym]?.realized || 0),
    }), { planned: 0, realized: 0 }));

    const exportReport = () => {
        const sheetRows = rows.map(p => {
            const row: Record<string, string | number> = {
                [t('excel.program')]: p.title,
                [t('excel.trainer')]: p.trainers.join(', '),
                [t('excel.category')]: p.competency_type || '-',
                [t('excel.branch')]: branchLabel(p.branches, t),
                [t('excel.target')]: p.target_label || '-',
                [t('excel.schedule')]: scheduleLabel(p, t) || '-',
            };
            months.forEach((ym, i) => {
                const m = p.months[ym];
                row[`${monthLabels[i]} ${t('excel.planShort')}`] = m?.planned || 0;
                row[`${monthLabels[i]} ${t('excel.realShort')}`] = m?.realized || 0;
            });
            row[t('stats.planned')] = p.totals.planned;
            row[t('stats.realized')] = p.totals.realized;
            row[t('stats.sessionAchievement')] = pct(p.session_achievement);
            row[t('excel.targetParticipants')] = p.target_participants;
            row[t('excel.completedParticipants')] = p.completed_participants;
            row[t('stats.outstanding')] = p.outstanding_participants;
            row[t('stats.participantCompletion')] = pct(p.participant_completion);
            return row;
        });
        const branchRows = rows.flatMap(p => p.branch_stats.map(b => ({
            [t('excel.program')]: p.title, [t('excel.branch')]: shortBranch(b.branch),
            [t('excel.targetParticipants')]: b.target, [t('excel.completedParticipants')]: b.completed,
            [t('stats.outstanding')]: b.target - b.completed, [t('stats.participantCompletion')]: pct(b.target ? Math.round(b.completed / b.target * 1000) / 10 : null),
        })));
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheetRows), t('excel.reportSheet'));
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(branchRows), t('excel.branchSheet'));
        XLSX.writeFile(wb, `Training Plan vs Realization ${year}${branch ? ` - ${shortBranch(branch)}` : ''}.xlsx`);
    };

    const selectCls = 'h-11 pl-4 pr-9 rounded-2xl border border-slate-100 bg-white font-black text-slate-600 text-[11px] uppercase tracking-wider outline-none focus:ring-4 focus:ring-indigo-500/10 shadow-sm appearance-none cursor-pointer';

    return (
        <div className="space-y-6 animate-in fade-in duration-500">
            {/* Filters - one wrapping row of same-height controls */}
            <div className="bg-white/50 backdrop-blur-md p-3 rounded-3xl border border-slate-100 flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[220px]">
                    <Search size={16} className="absolute left-4 top-3.5 text-slate-400" />
                    <input value={search} onChange={e => setSearch(e.target.value)} placeholder={t('filters.search')}
                        className="w-full h-11 pl-11 pr-4 rounded-2xl border border-slate-100 bg-white font-bold text-slate-600 text-sm outline-none focus:ring-4 focus:ring-indigo-500/10 shadow-sm" />
                </div>
                <div className="relative">
                    <select value={year} onChange={e => setYear(Number(e.target.value))} className={selectCls}>
                        {Array.from({ length: 5 }, (_, i) => now.getFullYear() + 1 - i).map(y => <option key={y} value={y}>{y}</option>)}
                    </select>
                    <ChevronDown size={14} className="absolute right-3 top-[15px] text-slate-400 pointer-events-none" />
                </div>
                <div className="relative">
                    <select value={branch} onChange={e => setBranch(e.target.value)} className={selectCls}>
                        <option value="">{t('filters.allBranches')}</option>
                        {(options?.branches || []).map(b => <option key={b} value={b}>{shortBranch(b)}</option>)}
                    </select>
                    <ChevronDown size={14} className="absolute right-3 top-[15px] text-slate-400 pointer-events-none" />
                </div>
                <div className="relative">
                    <select value={category} onChange={e => setCategory(e.target.value)} className={selectCls}>
                        <option value="">{t('filters.allCategories')}</option>
                        {CATEGORY_OPTIONS.map(c => <option key={c} value={c}>{t(`categories.${c}`)}</option>)}
                    </select>
                    <ChevronDown size={14} className="absolute right-3 top-[15px] text-slate-400 pointer-events-none" />
                </div>
                <button onClick={load} className="h-11 w-11 inline-flex items-center justify-center rounded-2xl border border-slate-100 bg-white text-slate-500 hover:text-indigo-600 shadow-sm" title={t('filters.refresh')}><RefreshCw size={16} /></button>
                <button onClick={exportReport} disabled={rows.length === 0} className="h-11 px-4 inline-flex items-center gap-2 whitespace-nowrap rounded-2xl border border-slate-200 bg-white text-slate-600 font-black text-[10px] uppercase tracking-widest hover:border-emerald-500 hover:text-emerald-600 disabled:opacity-50">
                    <Download size={14} /> {t('filters.export')}
                </button>
            </div>

            {/* Summary */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white rounded-3xl border border-slate-100 p-5">
                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 flex items-center gap-1.5"><CalendarRange size={12} /> {t('stats.sessions')}</p>
                    <p className="text-2xl font-black text-slate-800 mt-1">{totals.realized} <span className="text-base text-slate-400">/ {totals.planned}</span></p>
                    <ProgressBar value={totals.planned ? totals.realized / totals.planned * 100 : 0} tone="indigo" />
                    <p className="text-xs text-slate-500 mt-1.5">{t('stats.sessionAchievement')}: <b>{pct(totals.planned ? Math.round(totals.realized / totals.planned * 1000) / 10 : null)}</b></p>
                </div>
                <div className="bg-white rounded-3xl border border-slate-100 p-5">
                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 flex items-center gap-1.5"><Target size={12} /> {t('stats.obligations')}</p>
                    <p className="text-2xl font-black text-slate-800 mt-1">{totals.completed} <span className="text-base text-slate-400">/ {totals.target}</span></p>
                    <ProgressBar value={totals.target ? totals.completed / totals.target * 100 : 0} tone="emerald" />
                    <p className="text-xs text-slate-500 mt-1.5">{t('stats.obligationsHint', { pct: pct(totals.target ? Math.round(totals.completed / totals.target * 1000) / 10 : null) })}</p>
                    {report?.people && !q && (
                        <p className="text-xs text-slate-500 mt-0.5">{t('stats.peopleLine', { targeted: report.people.targeted, done: report.people.fully_completed })}</p>
                    )}
                </div>
                <div className="bg-white rounded-3xl border border-slate-100 p-5">
                    <p className="text-[10px] font-black uppercase tracking-widest text-rose-400">{t('stats.outstandingPeople')}</p>
                    {report?.people && !q ? (
                        <p className="text-2xl font-black text-rose-600 mt-1">{report.people.with_outstanding} <span className="text-base font-bold text-rose-300">{t('stats.peopleUnit')}</span></p>
                    ) : (
                        <p className="text-2xl font-black text-rose-600 mt-1">{totals.target - totals.completed}</p>
                    )}
                    <p className="text-xs text-slate-500 mt-1.5">{t('stats.outstandingObligations', { count: totals.target - totals.completed, plans: rows.length })}</p>
                </div>
                <div className="bg-white rounded-3xl border border-slate-100 p-5">
                    <p className="text-[10px] font-black uppercase tracking-widest text-amber-500">{t('stats.unlinked')}</p>
                    <p className="text-2xl font-black text-amber-600 mt-1">{report?.unlinked_sessions ?? 0}</p>
                    <p className="text-xs text-slate-500 mt-1.5">{t('stats.unlinkedHint', { year })}</p>
                </div>
            </div>

            {error && <p className="text-sm text-rose-600">{error}</p>}
            {notice && (
                <div className="flex items-center justify-between gap-3 bg-emerald-50 border border-emerald-100 text-emerald-700 text-sm font-semibold rounded-2xl px-4 py-3">
                    <span className="flex items-center gap-2"><Link2 size={16} /> {notice}</span>
                    <button onClick={() => setNotice('')} className="p-1 rounded-lg hover:bg-emerald-100"><X size={14} /></button>
                </div>
            )}

            {/* Plan vs realization matrix */}
            <div className="bg-white rounded-3xl border border-slate-100 overflow-x-auto">
                <table className="w-full text-sm min-w-[1100px]">
                    <thead className="bg-slate-50 text-[10px] font-black uppercase text-slate-400 tracking-wider">
                        <tr>
                            <th className="px-4 py-3 text-left sticky left-0 bg-slate-50 min-w-[240px]">{t('table.program')}</th>
                            {monthLabels.map(l => <th key={l} className="px-1 py-3 text-center w-12">{l}</th>)}
                            <th className="px-3 py-3 text-center">{t('table.sessions')}</th>
                            <th className="px-3 py-3 text-center">{t('table.participants')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading && !report ? (
                            <tr><td colSpan={15} className="px-4 py-12 text-center text-slate-400">{t('loading')}</td></tr>
                        ) : rows.length === 0 ? (
                            <tr><td colSpan={15} className="px-4 py-12 text-center text-slate-400 italic">{t('table.empty')}</td></tr>
                        ) : rows.map(p => (
                            <tr key={p.id} onClick={() => setDetailId(p.id)} className="border-t border-slate-50 hover:bg-indigo-50/30 cursor-pointer">
                                <td className="px-4 py-3 sticky left-0 bg-white">
                                    <p className="font-bold text-slate-800">{p.title}</p>
                                    <p className="text-[11px] text-slate-400">{[p.trainers.slice(0, 2).join(', ') + (p.trainers.length > 2 ? ` +${p.trainers.length - 2}` : ''), branchLabel(p.branches, t), p.target_label, scheduleLabel(p, t)].filter(Boolean).join(' • ')}</p>
                                </td>
                                {months.map(ym => {
                                    const m = p.months[ym];
                                    const empty = !m || (!m.planned && !m.realized && !m.scheduled && !m.unclosed);
                                    return (
                                        <td key={ym} className="px-1 py-3 text-center">
                                            <span className={`inline-block min-w-[40px] px-1.5 py-1 rounded-lg text-xs font-bold ${cellTone(m, ym, currentYm)}`}
                                                title={empty ? '' : t('table.cellTitle', { planned: m.planned, realized: m.realized, scheduled: m.scheduled, unclosed: m.unclosed })}>
                                                {empty ? '·' : `${m.realized}/${m.planned}`}
                                            </span>
                                        </td>
                                    );
                                })}
                                <td className="px-3 py-3 text-center min-w-[110px]">
                                    <p className="font-black text-slate-800">{p.totals.realized}/{p.totals.planned}</p>
                                    <p className="text-[11px] text-indigo-600 font-bold">{pct(p.session_achievement)}</p>
                                </td>
                                <td className="px-3 py-3 text-center min-w-[130px]">
                                    <p className="font-black text-slate-800">{p.completed_participants}/{p.target_participants}</p>
                                    <p className="text-[11px] font-bold"><span className="text-emerald-600">{pct(p.participant_completion)}</span>{p.outstanding_participants > 0 && <span className="text-rose-500"> • {t('table.outstandingShort', { count: p.outstanding_participants })}</span>}</p>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                    {rows.length > 0 && (
                        <tfoot className="bg-slate-50 font-black text-slate-700 text-xs">
                            <tr>
                                <td className="px-4 py-3 sticky left-0 bg-slate-50">{t('table.total')}</td>
                                {monthTotals.map((m, i) => <td key={months[i]} className="px-1 py-3 text-center">{m.planned || m.realized ? `${m.realized}/${m.planned}` : '·'}</td>)}
                                <td className="px-3 py-3 text-center">{totals.realized}/{totals.planned}</td>
                                <td className="px-3 py-3 text-center">{totals.completed}/{totals.target}</td>
                            </tr>
                        </tfoot>
                    )}
                </table>
            </div>
            <div className="flex flex-wrap gap-4 text-[11px] text-slate-500 px-1">
                <span>{t('legend.format')}</span>
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-emerald-100" /> {t('legend.met')}</span>
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-amber-100" /> {t('legend.ongoing')}</span>
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-rose-100" /> {t('legend.missed')}</span>
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-sky-100" /> {t('legend.unplanned')}</span>
            </div>

            {formPlan !== undefined && (
                <PlanFormModal plan={formPlan} employees={employees} options={options} onClose={() => setFormPlan(undefined)}
                    onSaved={saved => {
                        setFormPlan(undefined);
                        setNotice(saved.auto_linked_sessions > 0 ? t('autoLinked', { count: saved.auto_linked_sessions, title: saved.title }) : '');
                        load();
                        setDetailId(saved.id);
                    }} />
            )}
            {detailId !== null && formPlan === undefined && (
                <PlanDetailModal planId={detailId} onClose={() => setDetailId(null)} onChanged={load}
                    onEdit={p => setFormPlan(p)} />
            )}
        </div>
    );
}
