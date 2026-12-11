import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, Tag, X } from 'lucide-react';
import { API_BASE_URL } from '../config';

export interface CompetencyCatalogEntry {
    name: string;
    type: string;
    positions: string;
}

// The catalogue barely changes during a session - fetched once and shared by every picker.
let catalogPromise: Promise<CompetencyCatalogEntry[]> | null = null;
const loadCompetencyCatalog = () => {
    if (!catalogPromise) {
        catalogPromise = fetch(`${API_BASE_URL}/api/competency-catalog`)
            .then(res => (res.ok ? res.json() : []))
            .then(data => (Array.isArray(data) ? data : []))
            .catch(() => {
                catalogPromise = null;
                return [];
            });
    }
    return catalogPromise;
};

const useCompetencyCatalog = () => {
    const [catalog, setCatalog] = useState<CompetencyCatalogEntry[]>([]);
    useEffect(() => {
        let alive = true;
        loadCompetencyCatalog().then(c => { if (alive) setCatalog(c); });
        return () => { alive = false; };
    }, []);
    return catalog;
};

const TYPE_STYLES: Record<string, string> = {
    CORE: 'bg-sky-100 text-sky-700',
    FUNCTIONAL: 'bg-violet-100 text-violet-700',
    LEADERSHIP: 'bg-amber-100 text-amber-700',
};

interface CompetencyTagPickerProps {
    value: string[];
    onChange: (names: string[], selected: CompetencyCatalogEntry[]) => void;
    label?: string;
    showHint?: boolean;
    // Free text saved before the picker existed (e.g. a session's old "Competency Name").
    legacyText?: string;
    disabled?: boolean;
}

// Searchable multi-select over the employee competency catalogue (Kamus Kompetensi). Tags link
// learning to competencies so a competency gap can recommend it.
const CompetencyTagPicker = ({ value, onChange, label, showHint = true, legacyText, disabled }: CompetencyTagPickerProps) => {
    const { t } = useTranslation('competencyTags');
    const catalog = useCompetencyCatalog();
    const [open, setOpen] = useState(false);
    const [search, setSearch] = useState('');
    const boxRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        const close = (e: MouseEvent) => {
            if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
        };
        document.addEventListener('mousedown', close);
        return () => document.removeEventListener('mousedown', close);
    }, [open]);

    const byName = useMemo(() => new Map(catalog.map(c => [c.name, c])), [catalog]);
    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        const list = q
            ? catalog.filter(c => c.name.toLowerCase().includes(q) || c.positions.toLowerCase().includes(q))
            : catalog;
        return list.slice(0, 80);
    }, [catalog, search]);

    const emit = (names: string[]) => onChange(names, names.map(n => byName.get(n)).filter((c): c is CompetencyCatalogEntry => !!c));
    const toggle = (name: string) => emit(value.includes(name) ? value.filter(v => v !== name) : [...value, name]);

    const showLegacy = !!legacyText && value.length === 0;

    return (
        <div ref={boxRef}>
            <label className="block text-xs font-bold text-slate-500 uppercase mb-1.5">{label || t('picker.label')}</label>
            <div
                className={`min-h-[44px] w-full px-3 py-2 rounded-xl border border-slate-200 bg-white flex flex-wrap gap-1.5 items-center ${disabled ? 'opacity-60' : 'cursor-text focus-within:ring-2 focus-within:ring-indigo-500'}`}
                onClick={() => !disabled && setOpen(true)}
            >
                {value.map(name => {
                    const type = byName.get(name)?.type || '';
                    return (
                        <span key={name} className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold ${TYPE_STYLES[type] || 'bg-slate-100 text-slate-700'}`}>
                            {name}
                            {!disabled && (
                                <button
                                    type="button"
                                    aria-label={t('picker.remove', { name })}
                                    onClick={e => { e.stopPropagation(); toggle(name); }}
                                    className="hover:opacity-70"
                                >
                                    <X size={12} />
                                </button>
                            )}
                        </span>
                    );
                })}
                {value.length === 0 && <span className="text-sm text-slate-400">{t('picker.placeholder')}</span>}
            </div>
            {showLegacy && <p className="text-xs text-slate-400 mt-1">{t('picker.legacy', { value: legacyText })}</p>}
            {showHint && <p className="text-xs text-slate-400 mt-1">{t('picker.hint')}</p>}

            {open && !disabled && (
                <div className="mt-1 w-full bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
                    <div className="p-2 border-b border-slate-100 flex items-center gap-2">
                        <Search size={14} className="text-slate-400" />
                        <input
                            autoFocus
                            value={search}
                            onChange={e => setSearch(e.target.value)}
                            placeholder={t('picker.search')}
                            className="flex-1 text-sm outline-none"
                        />
                    </div>
                    <div className="max-h-56 overflow-y-auto">
                        {filtered.length === 0 && <p className="p-3 text-sm text-slate-400">{t('picker.empty')}</p>}
                        {filtered.map(c => {
                            const checked = value.includes(c.name);
                            return (
                                <button
                                    type="button"
                                    key={c.name}
                                    onClick={() => toggle(c.name)}
                                    className={`w-full text-left px-3 py-2 text-sm flex items-start gap-2 hover:bg-slate-50 ${checked ? 'bg-indigo-50' : ''}`}
                                >
                                    <input type="checkbox" readOnly checked={checked} className="mt-0.5 accent-indigo-600" />
                                    <span className="flex-1 min-w-0">
                                        <span className="font-medium text-slate-800">{c.name}</span>
                                        <span className="block text-xs text-slate-400 truncate">{c.positions}</span>
                                    </span>
                                    {c.type && (
                                        <span className={`shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${TYPE_STYLES[c.type] || 'bg-slate-100 text-slate-600'}`}>
                                            <Tag size={10} />{t(`types.${c.type}`, { defaultValue: c.type })}
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}
        </div>
    );
};

export default CompetencyTagPicker;
