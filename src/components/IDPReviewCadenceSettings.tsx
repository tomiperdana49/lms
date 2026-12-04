import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarClock, Search, X } from 'lucide-react';
import { API_BASE_URL } from '../config';

interface UnitCadence {
    organization_name: string;
    employee_count: number;
    months: number;
    updated_by?: string | null;
}

const CADENCE_OPTIONS = [1, 2, 3];

// HR: how often leaders must review the IDPs of each unit - every 1, 2 or 3 months, in calendar
// periods (2 = Jan-Feb, Mar-Apr, ...). Drives the review reminders, the review strip, the
// "not reviewed this period" filter and the leader's IDP points on the Leaderboard.
export default function IDPReviewCadenceSettings({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
    const { t } = useTranslation('idpPage');
    const [units, setUnits] = useState<UnitCadence[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [search, setSearch] = useState('');
    const [savingUnit, setSavingUnit] = useState<string | null>(null);

    useEffect(() => {
        fetch(`${API_BASE_URL}/api/idp/review-cadences`)
            .then(async res => {
                if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
                setUnits(await res.json());
            })
            .catch(err => setError(err.message))
            .finally(() => setLoading(false));
    }, []);

    const saveCadence = async (unit: UnitCadence, months: number) => {
        setSavingUnit(unit.organization_name);
        setError('');
        try {
            const res = await fetch(`${API_BASE_URL}/api/idp/review-cadences`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ organization_name: unit.organization_name, months })
            });
            if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
            setUnits(prev => prev.map(u => u.organization_name === unit.organization_name ? { ...u, months } : u));
            onSaved();
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setSavingUnit(null);
        }
    };

    const q = search.trim().toLowerCase();
    const shown = units.filter(u => !q || u.organization_name.toLowerCase().includes(q));
    const customCount = units.filter(u => u.months > 1).length;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={onClose}>
            <div className="bg-white rounded-3xl shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
                <div className="flex items-start justify-between gap-4 p-6 border-b border-gray-100">
                    <div className="flex items-start gap-3">
                        <div className="p-2 bg-indigo-50 rounded-xl"><CalendarClock className="w-5 h-5 text-indigo-600" /></div>
                        <div>
                            <h3 className="text-lg font-bold text-gray-800">{t('cadence.title')}</h3>
                            <p className="text-sm text-gray-500">{t('cadence.subtitle')}</p>
                        </div>
                    </div>
                    <button onClick={onClose} className="p-2 rounded-xl text-gray-400 hover:bg-gray-100" aria-label={t('cadence.close')}><X size={18} /></button>
                </div>

                <div className="px-6 pt-4 space-y-3">
                    <div className="relative">
                        <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-300" size={16} />
                        <input autoFocus value={search} onChange={e => setSearch(e.target.value)} placeholder={t('cadence.searchPlaceholder')} className="w-full pl-10 pr-4 py-2.5 bg-white border border-gray-200 rounded-2xl text-sm focus:border-indigo-300 outline-none" />
                    </div>
                    <p className="text-xs text-gray-400">{t('cadence.summary', { count: customCount })}</p>
                    {error && <p className="text-sm text-rose-600">{error}</p>}
                </div>

                <div className="overflow-y-auto px-6 py-4 space-y-2">
                    {loading ? (
                        <p className="text-center text-sm text-gray-400 py-8">{t('cadence.loading')}</p>
                    ) : shown.length === 0 ? (
                        <p className="text-center text-sm text-gray-400 py-8">{t('cadence.empty')}</p>
                    ) : shown.map(unit => (
                        <div key={unit.organization_name} className={`flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border ${unit.months > 1 ? 'border-indigo-200 bg-indigo-50/50' : 'border-gray-100'}`}>
                            <div className="min-w-0">
                                <p className="text-sm font-semibold text-gray-800 truncate">{unit.organization_name}</p>
                                <p className="text-xs text-gray-400">{t('cadence.employeeCount', { count: Number(unit.employee_count) })}</p>
                            </div>
                            <select
                                value={unit.months}
                                disabled={savingUnit === unit.organization_name}
                                onChange={e => saveCadence(unit, Number(e.target.value))}
                                className="px-3 py-2 bg-white border border-gray-200 rounded-xl text-sm font-semibold focus:border-indigo-300 outline-none disabled:opacity-50"
                            >
                                {CADENCE_OPTIONS.map(m => <option key={m} value={m}>{m === 1 ? t('cadence.optionMonthly') : t('cadence.option', { count: m })}</option>)}
                            </select>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}
