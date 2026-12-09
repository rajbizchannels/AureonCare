import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  LayoutDashboard, BookOpen, FileText, TrendingUp, TrendingDown,
  ArrowLeftRight, Receipt,
  Plus, Edit, Search, RefreshCw,
  CheckCircle, XCircle, ToggleLeft, ToggleRight, Send, Printer, X, Check,
  Save, ArrowUpRight, ArrowDownRight,
  Wallet, Activity, Layers
} from 'lucide-react';
import { formatCurrency, formatDate } from '../utils/formatters';
import { useAudit } from '../hooks/useAudit';
import { useApp } from '../context/AppContext';
import { useShellTab } from '../hooks/useShellTab';
import ThemedSelect from '../components/forms/ThemedSelect';
import { getTranslations } from '../config/translations';

const useT = () => getTranslations(useApp().language);

// ─── Shared UI primitives ─────────────────────────────────────────────────────

const Toggle = ({ value, onChange, label, disabled }) => (
  <button
    type="button"
    onClick={() => !disabled && onChange(!value)}
    disabled={disabled}
    className={`flex items-center gap-2 ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
    aria-pressed={value}
  >
    {value
      ? <ToggleRight className="w-6 h-6 text-green-400 flex-shrink-0" />
      : <ToggleLeft className="w-6 h-6 text-gray-400 flex-shrink-0" />}
    {label && <span className="text-sm">{label}</span>}
  </button>
);

const Badge = ({ status }) => {
  const t = useT();
  const STATUS_LABELS = {
    draft:        t.draft || 'Draft',
    posted:       t.posted || 'Posted',
    voided:       t.acctVoided || 'Voided',
    reversed:     t.reversed || 'Reversed',
    open:         t.acctOpen || 'Open',
    partial:      t.acctPartial || 'Partial',
    paid:         t.paid || 'Paid',
    written_off:  t.writtenOff || 'Written Off',
    disputed:     t.disputed || 'Disputed',
    collections:  t.collections || 'Collections',
    pending:      t.pending || 'Pending',
    approved:     t.acctApproved || 'Approved',
    completed:    t.completed || 'Completed',
    in_progress:  t.inProgress || 'In Progress',
    discrepancy:  t.discrepancy || 'Discrepancy',
    sent:         t.sent || 'Sent',
    cancelled:    t.cancelled || 'Cancelled',
  };
  const map = {
    draft:        'bg-gray-100 text-gray-700',
    posted:       'bg-green-100 text-green-700',
    voided:       'bg-red-100 text-red-600',
    reversed:     'bg-purple-100 text-purple-700',
    open:         'bg-blue-100 text-blue-700',
    partial:      'bg-yellow-100 text-yellow-700',
    paid:         'bg-green-100 text-green-700',
    written_off:  'bg-gray-100 text-gray-500',
    disputed:     'bg-orange-100 text-orange-700',
    collections:  'bg-red-100 text-red-700',
    pending:      'bg-yellow-100 text-yellow-700',
    approved:     'bg-blue-100 text-blue-700',
    completed:    'bg-green-100 text-green-700',
    in_progress:  'bg-indigo-100 text-indigo-700',
    discrepancy:  'bg-red-100 text-red-700',
    sent:         'bg-purple-100 text-purple-700',
    cancelled:    'bg-gray-100 text-gray-500',
  };
  return (
    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${map[status] || 'bg-gray-100 text-gray-600'}`}>
      {STATUS_LABELS[status] || status?.replace(/_/g, ' ')}
    </span>
  );
};

const StatCard = ({ label, value, sub, icon: Icon, color, trend }) => {
  const { theme } = useApp();
  return (
    <div className={`rounded-xl border p-4 flex items-start gap-3 ${theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-gray-200'}`}>
      <div className={`p-2.5 rounded-lg ${color || 'bg-emerald-100'}`}>
        <Icon size={20} className={color ? '' : 'text-emerald-600'} />
      </div>
      <div className="min-w-0 flex-1">
        <p className={`text-xs truncate ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>{label}</p>
        <p className={`text-xl font-bold mt-0.5 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{value}</p>
        {sub && <p className={`text-xs mt-0.5 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>{sub}</p>}
        {trend !== undefined && (
          <p className={`text-xs mt-0.5 flex items-center gap-1 ${trend >= 0 ? 'text-green-600' : 'text-red-500'}`}>
            {trend >= 0 ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
            {Math.abs(trend).toFixed(1)}%
          </p>
        )}
      </div>
    </div>
  );
};

const Modal = ({ title, onClose, children, wide }) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40">
    <div className={`bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full ${wide ? 'max-w-4xl' : 'max-w-xl'} max-h-[90vh] flex flex-col`}>
      <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-slate-700">
        <h2 className="font-semibold text-gray-900 dark:text-white text-base">{title}</h2>
        <button onClick={onClose} className="text-gray-400 hover:text-gray-600 dark:hover:text-slate-200">
          <X size={18} />
        </button>
      </div>
      <div className="overflow-y-auto flex-1 px-6 py-4">{children}</div>
    </div>
  </div>
);

const FormField = ({ label, required, error, children }) => (
  <div>
    <label className="block text-xs font-medium text-gray-600 dark:text-slate-400 mb-1">
      {label}{required && <span className="text-red-600 dark:text-red-400 ml-0.5">*</span>}
    </label>
    {children}
    {error && <p className="text-xs text-red-500 mt-0.5">{error}</p>}
  </div>
);

const Input = ({ className = '', ...props }) => (
  <input className={`w-full px-3 py-2 text-sm border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-500 focus:border-transparent ${className}`} {...props} />
);

const Select = ({ className = '', children, ...props }) => (
  <ThemedSelect focusClass="focus:ring-2 focus:ring-emerald-500" className={`text-sm ${className}`} {...props}>
    {children}
  </ThemedSelect>
);

const Textarea = ({ className = '', ...props }) => (
  <textarea className={`w-full px-3 py-2 text-sm border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-500 resize-none ${className}`} rows={3} {...props} />
);

const Btn = ({ variant = 'primary', size = 'sm', icon: Icon, children, className = '', ...props }) => {
  const base = 'inline-flex items-center gap-1.5 font-medium rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-offset-1';
  const sizes = { xs: 'px-2 py-1 text-xs', sm: 'px-3 py-1.5 text-sm', md: 'px-4 py-2 text-sm' };
  const variants = {
    primary: 'bg-emerald-700 text-white hover:bg-emerald-800 focus:ring-emerald-500',
    secondary: 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600 focus:ring-gray-400',
    danger: 'bg-red-600 text-white hover:bg-red-700 focus:ring-red-500',
    success: 'bg-green-700 text-white hover:bg-green-800 focus:ring-green-500',
    warning: 'bg-yellow-700 text-white hover:bg-yellow-800 focus:ring-yellow-400',
    ghost: 'text-gray-600 hover:bg-gray-100 dark:text-slate-300 dark:hover:bg-slate-700 focus:ring-gray-300',
  };
  return (
    <button className={`${base} ${sizes[size]} ${variants[variant]} ${className}`} {...props}>
      {Icon && <Icon size={size === 'xs' ? 12 : 14} />}
      {children}
    </button>
  );
};

const Table = ({ headers, children, empty, theme }) => (
  <div className={`overflow-x-auto rounded-xl border ${theme === 'dark' ? 'border-slate-700' : 'border-gray-200'}`}>
    <table className="w-full text-sm">
      <thead className={`text-xs ${theme === 'dark' ? 'bg-slate-900 text-slate-400' : 'bg-gray-50 text-gray-500'}`}>
        <tr>{headers.map((h, i) => <th key={i} className="px-4 py-3 text-left font-medium whitespace-nowrap">{h}</th>)}</tr>
      </thead>
      <tbody className={`divide-y ${theme === 'dark' ? 'divide-slate-700 bg-slate-800' : 'divide-gray-100 bg-white'}`}>
        {children}
      </tbody>
    </table>
    {empty && <div className={`text-center py-12 text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>{empty}</div>}
  </div>
);

// ─── Label maps (plain helpers; receive t) ────────────────────────────────────

const getAccountTypeLabels = (t) => ({
  asset:            t.acctTypeAsset || 'Asset',
  liability:        t.acctTypeLiability || 'Liability',
  equity:           t.acctTypeEquity || 'Equity',
  revenue:          t.acctTypeRevenue || 'Revenue',
  expense:          t.acctTypeExpense || 'Expense',
  contra_asset:     t.acctTypeContraAsset || 'Contra Asset',
  contra_liability: t.acctTypeContraLiability || 'Contra Liability',
  contra_revenue:   t.acctTypeContraRevenue || 'Contra Revenue',
});

const getEntryTypeLabels = (t) => ({
  manual:       t.acctEntryManual || 'Manual',
  adjusting:    t.acctEntryAdjusting || 'Adjusting',
  closing:      t.acctEntryClosing || 'Closing',
  reversing:    t.acctEntryReversing || 'Reversing',
  auto_billing: t.acctEntryAutoBilling || 'Auto Billing',
  auto_rcm:     t.acctEntryAutoRcm || 'Auto RCM',
  auto_payment: t.acctEntryAutoPayment || 'Auto Payment',
});

const getPartyTypeLabels = (t) => ({
  patient:     t.patient || 'Patient',
  insurance:   t.insurance || 'Insurance',
  vendor:      t.acctVendor || 'Vendor',
  refund:      t.acctRefund || 'Refund',
  employee:    t.acctEmployee || 'Employee',
  bank:        t.acctBank || 'Bank',
  internal:    t.acctInternal || 'Internal',
  other:       t.other || 'Other',
});

const getStatusLabels = (t) => ({
  draft:       t.draft || 'Draft',
  posted:      t.posted || 'Posted',
  voided:      t.acctVoided || 'Voided',
  reversed:    t.reversed || 'Reversed',
  open:        t.acctOpen || 'Open',
  partial:     t.acctPartial || 'Partial',
  paid:        t.paid || 'Paid',
  written_off: t.writtenOff || 'Written Off',
  disputed:    t.disputed || 'Disputed',
  collections: t.collections || 'Collections',
  pending:     t.pending || 'Pending',
  approved:    t.acctApproved || 'Approved',
});

// ─── Sub-forms ────────────────────────────────────────────────────────────────

const AccountForm = ({ accounts, onSave, onClose, initial }) => {
  const t = useT();
  const ACCOUNT_TYPE_LABELS = getAccountTypeLabels(t);
  const [form, setForm] = useState({
    accountName: initial?.accountName || '',
    accountType: initial?.accountType || 'asset',
    accountSubtype: initial?.accountSubtype || '',
    parentAccountId: initial?.parentAccountId || '',
    normalBalance: initial?.normalBalance || 'debit',
    currency: initial?.currency || 'USD',
    description: initial?.description || '',
    openingBalance: initial?.openingBalance || 0,
    linkedToAr: initial?.linkedToAr || false,
    linkedToAp: initial?.linkedToAp || false,
    linkedToBilling: initial?.linkedToBilling || false,
    linkedToClaims: initial?.linkedToClaims || false,
    isActive: initial?.isActive !== false,
  });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const normalBalanceDefault = { asset: 'debit', contra_asset: 'credit', liability: 'credit', contra_liability: 'debit', equity: 'credit', revenue: 'credit', contra_revenue: 'debit', expense: 'debit' };

  const validate = () => {
    const e = {};
    if (!form.accountName.trim()) e.accountName = t.acctAccountNameRequired || 'Account name is required';
    if (!form.accountType) e.accountType = t.acctAccountTypeRequired || 'Account type is required';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validate()) return;
    setSaving(true);
    try { await onSave(form); } finally { setSaving(false); }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <FormField label={t.accountName || 'Account Name'} required error={errors.accountName}>
          <Input value={form.accountName} onChange={e => setForm(f => ({ ...f, accountName: e.target.value }))} placeholder={t.acctAccountNamePlaceholder || 'e.g. Checking Account'} />
        </FormField>
        <FormField label={t.accountType || 'Account Type'} required error={errors.accountType}>
          <Select value={form.accountType} onChange={e => {
            const typ = e.target.value;
            setForm(f => ({ ...f, accountType: typ, normalBalance: normalBalanceDefault[typ] || 'debit' }));
          }}>
            {['asset','liability','equity','revenue','expense','contra_asset','contra_liability','contra_revenue'].map(typ => (
              <option key={typ} value={typ}>{ACCOUNT_TYPE_LABELS[typ] || typ.replace(/_/g, ' ')}</option>
            ))}
          </Select>
        </FormField>
        <FormField label={t.accountSubtype || 'Account Subtype'}>
          <Input value={form.accountSubtype} onChange={e => setForm(f => ({ ...f, accountSubtype: e.target.value }))} placeholder={t.acctSubtypePlaceholder || 'e.g. current_asset'} />
        </FormField>
        <FormField label={t.normalBalance || 'Normal Balance'} required>
          <Select value={form.normalBalance} onChange={e => setForm(f => ({ ...f, normalBalance: e.target.value }))}>
            <option value="debit">{t.debit || 'Debit'}</option>
            <option value="credit">{t.credit || 'Credit'}</option>
          </Select>
        </FormField>
        <FormField label={t.parentAccount || 'Parent Account'}>
          <Select value={form.parentAccountId} onChange={e => setForm(f => ({ ...f, parentAccountId: e.target.value }))}>
            <option value="">{t.acctNoneOption || '— None —'}</option>
            {accounts.filter(a => a.id !== initial?.id).map(a => (
              <option key={a.id} value={a.id}>{a.accountNumber} — {a.accountName}</option>
            ))}
          </Select>
        </FormField>
        <FormField label={t.currency || 'Currency'}>
          <Select value={form.currency} onChange={e => setForm(f => ({ ...f, currency: e.target.value }))}>
            {['USD','EUR','GBP','CAD','AUD'].map(c => <option key={c} value={c}>{c}</option>)}
          </Select>
        </FormField>
      </div>
      {!initial && (
        <FormField label={t.openingBalance || 'Opening Balance'}>
          <Input type="number" step="0.01" value={form.openingBalance} onChange={e => setForm(f => ({ ...f, openingBalance: e.target.value }))} />
        </FormField>
      )}
      <FormField label={t.description || 'Description'}>
        <Textarea value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} placeholder={t.acctAccountDescriptionPlaceholder || 'Account description...'} />
      </FormField>
      <div className="space-y-2">
        <p className="text-xs font-medium text-gray-600 dark:text-slate-400">{t.acctModuleIntegrations || 'Module Integrations'}</p>
        <div className="grid grid-cols-2 gap-3">
          <Toggle value={form.linkedToAr} onChange={v => setForm(f => ({ ...f, linkedToAr: v }))} label={t.acctLinkToAR || 'Link to Accounts Receivable'} />
          <Toggle value={form.linkedToAp} onChange={v => setForm(f => ({ ...f, linkedToAp: v }))} label={t.acctLinkToAP || 'Link to Accounts Payable'} />
          <Toggle value={form.linkedToBilling} onChange={v => setForm(f => ({ ...f, linkedToBilling: v }))} label={t.acctLinkToBilling || 'Link to Billing Module'} />
          <Toggle value={form.linkedToClaims} onChange={v => setForm(f => ({ ...f, linkedToClaims: v }))} label={t.acctLinkToClaims || 'Link to RCM/Claims'} />
        </div>
      </div>
      {initial && (
        <Toggle value={form.isActive} onChange={v => setForm(f => ({ ...f, isActive: v }))} label={t.acctAccountIsActive || 'Account is Active'} />
      )}
      <div className="flex gap-2 pt-2 justify-end">
        <Btn variant="secondary" type="button" onClick={onClose}>{t.cancel || 'Cancel'}</Btn>
        <Btn variant="primary" type="submit" icon={Save} disabled={saving}>{saving ? (t.saving || 'Saving...') : initial ? (t.acctUpdateAccount || 'Update Account') : (t.acctCreateAccount || 'Create Account')}</Btn>
      </div>
    </form>
  );
};

const JournalEntryForm = ({ accounts, onSave, onClose, currency = 'USD' }) => {
  const t = useT();
  const ENTRY_TYPE_LABELS = getEntryTypeLabels(t);
  const REFERENCE_TYPE_LABELS = {
    claim:       t.claim || 'Claim',
    payment:     t.acctPayment || 'Payment',
    invoice:     t.invoice || 'Invoice',
    patient:     t.patient || 'Patient',
    appointment: t.appointment || 'Appointment',
  };
  const [form, setForm] = useState({ entryDate: new Date().toISOString().split('T')[0], description: '', entryType: 'manual', referenceType: '', referenceNumber: '', notes: '' });
  const [lines, setLines] = useState([{ accountId: '', entryType: 'debit', amount: '', description: '' }, { accountId: '', entryType: 'credit', amount: '', description: '' }]);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const totalDebit  = lines.filter(l => l.entryType === 'debit').reduce((s, l) => s + (parseFloat(l.amount) || 0), 0);
  const totalCredit = lines.filter(l => l.entryType === 'credit').reduce((s, l) => s + (parseFloat(l.amount) || 0), 0);
  const isBalanced  = Math.abs(totalDebit - totalCredit) < 0.01 && totalDebit > 0;

  const addLine = () => setLines(l => [...l, { accountId: '', entryType: 'debit', amount: '', description: '' }]);
  const removeLine = (i) => setLines(l => l.filter((_, idx) => idx !== i));
  const updateLine = (i, field, val) => setLines(l => l.map((line, idx) => idx === i ? { ...line, [field]: val } : line));

  const validate = () => {
    const e = {};
    if (!form.entryDate) e.entryDate = t.acctEntryDateRequired || 'Entry date is required';
    if (!form.description.trim()) e.description = t.acctDescriptionRequired || 'Description is required';
    if (lines.length < 2) e.lines = t.acctAtLeastTwoLines || 'At least 2 lines required';
    if (!isBalanced) e.balance = t.acctDebitsCreditsMustBalance || 'Debits and credits must balance';
    for (const l of lines) { if (!l.accountId || !l.amount) { e.lines = t.acctLinesNeedAccountAmount || 'All lines need an account and amount'; break; } }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validate()) return;
    setSaving(true);
    try { await onSave({ ...form, lines }); } finally { setSaving(false); }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <FormField label={t.entryDate || 'Entry Date'} required error={errors.entryDate}>
          <Input type="date" value={form.entryDate} onChange={e => setForm(f => ({ ...f, entryDate: e.target.value }))} />
        </FormField>
        <FormField label={t.entryType || 'Entry Type'}>
          <Select value={form.entryType} onChange={e => setForm(f => ({ ...f, entryType: e.target.value }))}>
            {['manual','adjusting','closing','reversing','auto_billing','auto_rcm','auto_payment'].map(typ => (
              <option key={typ} value={typ}>{ENTRY_TYPE_LABELS[typ] || typ.replace(/_/g, ' ')}</option>
            ))}
          </Select>
        </FormField>
        <FormField label={t.description || 'Description'} required error={errors.description} className="col-span-2">
          <Input value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} placeholder={t.acctJournalEntryDescriptionPlaceholder || 'Journal entry description'} />
        </FormField>
        <FormField label={t.referenceType || 'Reference Type'}>
          <Select value={form.referenceType} onChange={e => setForm(f => ({ ...f, referenceType: e.target.value }))}>
            <option value="">{t.acctNoReference || 'None'}</option>
            {['claim','payment','invoice','patient','appointment'].map(typ => <option key={typ} value={typ}>{REFERENCE_TYPE_LABELS[typ] || typ}</option>)}
          </Select>
        </FormField>
        <FormField label={t.referenceNumber || 'Reference #'}>
          <Input value={form.referenceNumber} onChange={e => setForm(f => ({ ...f, referenceNumber: e.target.value }))} placeholder={t.acctOptionalReference || 'Optional reference'} />
        </FormField>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-xs font-medium text-gray-600 dark:text-slate-400">{t.acctJournalLines || 'Journal Lines'}</p>
          <button type="button" onClick={addLine} className="text-xs text-emerald-700 hover:text-emerald-800 dark:text-emerald-400 dark:hover:text-emerald-300 flex items-center gap-1">
            <Plus size={12} /> {t.acctAddLine || 'Add Line'}
          </button>
        </div>
        {errors.lines && <p className="text-xs text-red-500">{errors.lines}</p>}
        {lines.map((line, i) => (
          <div key={i} className="grid grid-cols-12 gap-2 items-start">
            <div className="col-span-5">
              <Select value={line.accountId} onChange={e => updateLine(i, 'accountId', e.target.value)}>
                <option value="">{t.acctSelectAccount || 'Select account…'}</option>
                {accounts.filter(a => a.isActive).map(a => (
                  <option key={a.id} value={a.id}>{a.accountNumber} — {a.accountName}</option>
                ))}
              </Select>
            </div>
            <div className="col-span-2">
              <Select value={line.entryType} onChange={e => updateLine(i, 'entryType', e.target.value)}>
                <option value="debit">{t.debit || 'Debit'}</option>
                <option value="credit">{t.credit || 'Credit'}</option>
              </Select>
            </div>
            <div className="col-span-3">
              <Input type="number" step="0.01" min="0" placeholder={t.amount || 'Amount'} value={line.amount} onChange={e => updateLine(i, 'amount', e.target.value)} />
            </div>
            <div className="col-span-1">
              {lines.length > 2 && (
                <button type="button" onClick={() => removeLine(i)} className="p-2 text-red-500 hover:bg-red-50 rounded">
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
        ))}
        <div className={`flex gap-6 text-sm px-2 py-1.5 rounded-lg ${isBalanced ? 'bg-green-50 dark:bg-green-900/20' : 'bg-red-50 dark:bg-red-900/20'}`}>
          <span>{t.debit || 'Debit'}: <strong className="text-green-700 dark:text-green-400">{formatCurrency(totalDebit, currency)}</strong></span>
          <span>{t.credit || 'Credit'}: <strong className="text-red-700 dark:text-red-400">{formatCurrency(totalCredit, currency)}</strong></span>
          {isBalanced
            ? <span className="text-green-700 dark:text-green-400 flex items-center gap-1"><CheckCircle size={13} />{t.acctBalanced || 'Balanced'}</span>
            : <span className="text-red-700 dark:text-red-400">{(t.acctNotBalancedDiff || 'Not balanced (diff: {amount})').replace('{amount}', formatCurrency(Math.abs(totalDebit - totalCredit), currency))}</span>}
        </div>
      </div>

      <FormField label={t.notes || 'Notes'}><Textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></FormField>
      <div className="flex gap-2 pt-2 justify-end">
        <Btn variant="secondary" type="button" onClick={onClose}>{t.cancel || 'Cancel'}</Btn>
        <Btn variant="primary" type="submit" icon={Save} disabled={saving || !isBalanced}>{saving ? (t.saving || 'Saving...') : (t.acctCreateEntry || 'Create Entry')}</Btn>
      </div>
    </form>
  );
};

const ARForm = ({ accounts, onSave, onClose }) => {
  const t = useT();
  const [form, setForm] = useState({ arType: 'patient', patientName: '', payerName: '', originalAmount: '', dueDate: '', serviceDate: '', notes: '', accountId: '' });
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.originalAmount || !form.dueDate) return;
    setSaving(true);
    try { await onSave(form); } finally { setSaving(false); }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <FormField label={t.arType || 'AR Type'} required>
          <Select value={form.arType} onChange={e => setForm(f => ({ ...f, arType: e.target.value }))}>
            <option value="patient">{t.patient || 'Patient'}</option>
            <option value="insurance">{t.insurance || 'Insurance'}</option>
            <option value="other">{t.other || 'Other'}</option>
          </Select>
        </FormField>
        {form.arType === 'patient'
          ? <FormField label={t.acctPatientName || 'Patient Name'}><Input value={form.patientName} onChange={e => setForm(f => ({ ...f, patientName: e.target.value }))} /></FormField>
          : <FormField label={t.payerName || 'Payer Name'}><Input value={form.payerName} onChange={e => setForm(f => ({ ...f, payerName: e.target.value }))} /></FormField>}
        <FormField label={t.originalAmount || 'Original Amount'} required>
          <Input type="number" step="0.01" min="0" value={form.originalAmount} onChange={e => setForm(f => ({ ...f, originalAmount: e.target.value }))} placeholder="0.00" />
        </FormField>
        <FormField label={t.dueDate || 'Due Date'} required>
          <Input type="date" value={form.dueDate} onChange={e => setForm(f => ({ ...f, dueDate: e.target.value }))} />
        </FormField>
        <FormField label={t.serviceDate || 'Service Date'}>
          <Input type="date" value={form.serviceDate} onChange={e => setForm(f => ({ ...f, serviceDate: e.target.value }))} />
        </FormField>
        <FormField label={t.glAccount || 'GL Account'} className="col-span-2">
          <Select value={form.accountId} onChange={e => setForm(f => ({ ...f, accountId: e.target.value }))}>
            <option value="">{t.acctSelectAccount || 'Select account…'}</option>
            {accounts.filter(a => a.linkedToAr).map(a => (
              <option key={a.id} value={a.id}>{a.accountNumber} — {a.accountName}</option>
            ))}
          </Select>
        </FormField>
      </div>
      <FormField label={t.notes || 'Notes'}><Textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></FormField>
      <div className="flex gap-2 pt-2 justify-end">
        <Btn variant="secondary" type="button" onClick={onClose}>{t.cancel || 'Cancel'}</Btn>
        <Btn variant="primary" type="submit" icon={Save} disabled={saving}>{saving ? (t.saving || 'Saving...') : (t.acctCreateARRecord || 'Create AR Record')}</Btn>
      </div>
    </form>
  );
};

const APForm = ({ accounts, onSave, onClose }) => {
  const t = useT();
  const [form, setForm] = useState({ apType: 'vendor', vendorName: '', vendorReference: '', invoiceAmount: '', invoiceDate: '', dueDate: '', expenseCategory: '', department: '', notes: '', accountId: '' });
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.vendorName.trim() || !form.invoiceAmount || !form.invoiceDate || !form.dueDate) return;
    setSaving(true);
    try { await onSave(form); } finally { setSaving(false); }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <FormField label={t.apType || 'AP Type'} required>
          <Select value={form.apType} onChange={e => setForm(f => ({ ...f, apType: e.target.value }))}>
            <option value="vendor">{t.acctVendor || 'Vendor'}</option>
            <option value="refund">{t.acctRefund || 'Refund'}</option>
            <option value="employee">{t.acctEmployee || 'Employee'}</option>
            <option value="other">{t.other || 'Other'}</option>
          </Select>
        </FormField>
        <FormField label={t.vendorName || 'Vendor Name'} required>
          <Input value={form.vendorName} onChange={e => setForm(f => ({ ...f, vendorName: e.target.value }))} placeholder={t.acctVendorNamePlaceholder || 'Vendor or payee name'} />
        </FormField>
        <FormField label={t.vendorInvoiceNumber || 'Vendor Invoice #'}>
          <Input value={form.vendorReference} onChange={e => setForm(f => ({ ...f, vendorReference: e.target.value }))} />
        </FormField>
        <FormField label={t.acctInvoiceAmount || 'Invoice Amount'} required>
          <Input type="number" step="0.01" min="0" value={form.invoiceAmount} onChange={e => setForm(f => ({ ...f, invoiceAmount: e.target.value }))} placeholder="0.00" />
        </FormField>
        <FormField label={t.acctInvoiceDate || 'Invoice Date'} required>
          <Input type="date" value={form.invoiceDate} onChange={e => setForm(f => ({ ...f, invoiceDate: e.target.value }))} />
        </FormField>
        <FormField label={t.dueDate || 'Due Date'} required>
          <Input type="date" value={form.dueDate} onChange={e => setForm(f => ({ ...f, dueDate: e.target.value }))} />
        </FormField>
        <FormField label={t.expenseCategory || 'Expense Category'}>
          <Input value={form.expenseCategory} onChange={e => setForm(f => ({ ...f, expenseCategory: e.target.value }))} placeholder={t.acctExpenseCategoryPlaceholder || 'e.g. Medical Supplies'} />
        </FormField>
        <FormField label={t.acctDepartment || 'Department'}>
          <Input value={form.department} onChange={e => setForm(f => ({ ...f, department: e.target.value }))} placeholder={t.acctDepartmentPlaceholder || 'e.g. Radiology'} />
        </FormField>
        <FormField label={t.glAccount || 'GL Account'} className="col-span-2">
          <Select value={form.accountId} onChange={e => setForm(f => ({ ...f, accountId: e.target.value }))}>
            <option value="">{t.acctSelectAccount || 'Select account…'}</option>
            {accounts.filter(a => a.linkedToAp || a.accountType === 'liability').map(a => (
              <option key={a.id} value={a.id}>{a.accountNumber} — {a.accountName}</option>
            ))}
          </Select>
        </FormField>
      </div>
      <FormField label={t.notes || 'Notes'}><Textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></FormField>
      <div className="flex gap-2 pt-2 justify-end">
        <Btn variant="secondary" type="button" onClick={onClose}>{t.cancel || 'Cancel'}</Btn>
        <Btn variant="primary" type="submit" icon={Save} disabled={saving}>{saving ? (t.saving || 'Saving...') : (t.acctCreateAPRecord || 'Create AP Record')}</Btn>
      </div>
    </form>
  );
};

const ReconciliationForm = ({ accounts, onSave, onClose }) => {
  const t = useT();
  const PARTY_TYPE_LABELS = getPartyTypeLabels(t);
  const [form, setForm] = useState({ accountId: '', reconciliationType: 'bank', periodStart: '', periodEnd: '', statementBalance: '', notes: '' });
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.accountId || !form.periodStart || !form.periodEnd || form.statementBalance === '') return;
    setSaving(true);
    try { await onSave(form); } finally { setSaving(false); }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <FormField label={t.acctAccount || 'Account'} required>
          <Select value={form.accountId} onChange={e => setForm(f => ({ ...f, accountId: e.target.value }))}>
            <option value="">{t.acctSelectAccount || 'Select account…'}</option>
            {accounts.filter(a => a.isActive).map(a => (
              <option key={a.id} value={a.id}>{a.accountNumber} — {a.accountName}</option>
            ))}
          </Select>
        </FormField>
        <FormField label={t.type || 'Type'} required>
          <Select value={form.reconciliationType} onChange={e => setForm(f => ({ ...f, reconciliationType: e.target.value }))}>
            {['bank','insurance','patient','vendor'].map(typ => <option key={typ} value={typ}>{PARTY_TYPE_LABELS[typ] || typ}</option>)}
          </Select>
        </FormField>
        <FormField label={t.acctPeriodStart || 'Period Start'} required>
          <Input type="date" value={form.periodStart} onChange={e => setForm(f => ({ ...f, periodStart: e.target.value }))} />
        </FormField>
        <FormField label={t.acctPeriodEnd || 'Period End'} required>
          <Input type="date" value={form.periodEnd} onChange={e => setForm(f => ({ ...f, periodEnd: e.target.value }))} />
        </FormField>
        <FormField label={t.acctStatementBalance || 'Statement Balance'} required className="col-span-2">
          <Input type="number" step="0.01" value={form.statementBalance} onChange={e => setForm(f => ({ ...f, statementBalance: e.target.value }))} placeholder={t.acctStatementBalancePlaceholder || 'Balance per bank/payer statement'} />
        </FormField>
      </div>
      <FormField label={t.notes || 'Notes'}><Textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></FormField>
      <div className="flex gap-2 pt-2 justify-end">
        <Btn variant="secondary" type="button" onClick={onClose}>{t.cancel || 'Cancel'}</Btn>
        <Btn variant="primary" type="submit" icon={Save} disabled={saving}>{saving ? (t.saving || 'Saving...') : (t.acctStartReconciliation || 'Start Reconciliation')}</Btn>
      </div>
    </form>
  );
};

const StatementForm = ({ onSave, onClose, currency = 'USD' }) => {
  const t = useT();
  const PARTY_TYPE_LABELS = getPartyTypeLabels(t);
  const AMOUNT_FIELD_LABELS = {
    previousBalance: t.acctPreviousBalance || 'Previous Balance',
    charges:         t.acctCharges || 'Charges',
    payments:        t.payments || 'Payments',
    adjustments:     t.acctAdjustments || 'Adjustments',
  };
  const [form, setForm] = useState({ statementType: 'patient', recipientName: '', recipientEmail: '', statementDate: new Date().toISOString().split('T')[0], periodStart: '', periodEnd: '', dueDate: '', previousBalance: 0, charges: 0, payments: 0, adjustments: 0, notes: '' });
  const [saving, setSaving] = useState(false);
  const currentBalance = parseFloat(form.previousBalance) + parseFloat(form.charges) - parseFloat(form.payments) - parseFloat(form.adjustments);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.statementDate || !form.periodStart || !form.periodEnd) return;
    setSaving(true);
    try { await onSave(form); } finally { setSaving(false); }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <FormField label={t.acctStatementType || 'Statement Type'} required>
          <Select value={form.statementType} onChange={e => setForm(f => ({ ...f, statementType: e.target.value }))}>
            {['patient','insurance','vendor','internal'].map(typ => <option key={typ} value={typ}>{PARTY_TYPE_LABELS[typ] || typ}</option>)}
          </Select>
        </FormField>
        <FormField label={t.acctStatementDate || 'Statement Date'} required>
          <Input type="date" value={form.statementDate} onChange={e => setForm(f => ({ ...f, statementDate: e.target.value }))} />
        </FormField>
        <FormField label={t.acctRecipientName || 'Recipient Name'}>
          <Input value={form.recipientName} onChange={e => setForm(f => ({ ...f, recipientName: e.target.value }))} />
        </FormField>
        <FormField label={t.acctRecipientEmail || 'Recipient Email'}>
          <Input type="email" value={form.recipientEmail} onChange={e => setForm(f => ({ ...f, recipientEmail: e.target.value }))} />
        </FormField>
        <FormField label={t.acctPeriodStart || 'Period Start'} required>
          <Input type="date" value={form.periodStart} onChange={e => setForm(f => ({ ...f, periodStart: e.target.value }))} />
        </FormField>
        <FormField label={t.acctPeriodEnd || 'Period End'} required>
          <Input type="date" value={form.periodEnd} onChange={e => setForm(f => ({ ...f, periodEnd: e.target.value }))} />
        </FormField>
        <FormField label={t.dueDate || 'Due Date'}>
          <Input type="date" value={form.dueDate} onChange={e => setForm(f => ({ ...f, dueDate: e.target.value }))} />
        </FormField>
        <div />
        {['previousBalance','charges','payments','adjustments'].map(field => (
          <FormField key={field} label={AMOUNT_FIELD_LABELS[field] || field.replace(/([A-Z])/g, ' $1').replace(/^\w/, c => c.toUpperCase())}>
            <Input type="number" step="0.01" min="0" value={form[field]} onChange={e => setForm(f => ({ ...f, [field]: e.target.value }))} />
          </FormField>
        ))}
      </div>
      <div className="bg-emerald-50 dark:bg-emerald-900/20 rounded-lg p-3 text-sm">
        <span className="font-medium">{t.acctCurrentBalance || 'Current Balance'}: </span>
        <span className={currentBalance > 0 ? 'text-red-700 dark:text-red-400 font-bold' : 'text-green-700 dark:text-green-400 font-bold'}>{formatCurrency(currentBalance, currency)}</span>
      </div>
      <FormField label={t.notes || 'Notes'}><Textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></FormField>
      <div className="flex gap-2 pt-2 justify-end">
        <Btn variant="secondary" type="button" onClick={onClose}>{t.cancel || 'Cancel'}</Btn>
        <Btn variant="primary" type="submit" icon={Save} disabled={saving}>{saving ? (t.saving || 'Saving...') : (t.acctCreateStatement || 'Create Statement')}</Btn>
      </div>
    </form>
  );
};

// ─── Main View ────────────────────────────────────────────────────────────────

const TABS = [
  { id: 'overview',   label: 'Overview',       icon: LayoutDashboard },
  { id: 'accounts',   label: 'Chart of Accts', icon: BookOpen },
  { id: 'journal',    label: 'Journal',        icon: FileText },
  { id: 'ar',         label: 'Receivables',    icon: TrendingUp },
  { id: 'ap',         label: 'Payables',       icon: TrendingDown },
  { id: 'reconcile',  label: 'Reconciliation', icon: ArrowLeftRight },
  { id: 'statements', label: 'Statements',     icon: Receipt },
];

export default function AccountsView({ theme, api, user, addNotification, setCurrentModule, currency = 'USD', activeTab: shellTab, onTabChange }) {
  const t = useT();
  const ACCOUNT_TYPE_LABELS = getAccountTypeLabels(t);
  const ENTRY_TYPE_LABELS = getEntryTypeLabels(t);
  const PARTY_TYPE_LABELS = getPartyTypeLabels(t);
  const STATUS_LABELS = getStatusLabels(t);
  const TAB_LABELS = {
    overview:   t.overviewTab || 'Overview',
    accounts:   t.chartOfAccounts || 'Chart of Accounts',
    journal:    t.journal || 'Journal',
    ar:         t.receivables || 'Receivables',
    ap:         t.payables || 'Payables',
    reconcile:  t.reconciliation || 'Reconciliation',
    statements: t.statements || 'Statements',
  };
  const AGING_LABELS = {
    current:     t.acctAgingCurrent || 'Current',
    days1_30:    t.acctAging1to30 || '1-30 Days',
    days31_60:   t.acctAging31to60 || '31-60 Days',
    days61_90:   t.acctAging61to90 || '61-90 Days',
    days91_120:  t.acctAging91to120 || '91-120 Days',
    days120Plus: t.acctAging120Plus || '120+ Days',
  };
  // Stable ref so addNotification never triggers fetchData recreation
  const notifyRef = useRef(addNotification);
  useEffect(() => { notifyRef.current = addNotification; }, [addNotification]);
  // Same pattern for translations, so a language switch doesn't recreate fetchData
  const tRef = useRef(t);
  useEffect(() => { tRef.current = t; }, [t]);

  const [activeTab, setActiveTab, tabsInShell] = useShellTab(shellTab, onTabChange, 'overview');
  const [loading, setLoading] = useState(false);

  // Data
  const [accounts,        setAccounts]        = useState([]);
  const [journalEntries,  setJournalEntries]  = useState([]);
  const [receivables,     setReceivables]     = useState([]);
  const [payables,        setPayables]        = useState([]);
  const [reconciliations, setReconciliations] = useState([]);
  const [statements,      setStatements]      = useState([]);
  const [dashboard,       setDashboard]       = useState(null);

  // Modals
  const [showAccountForm, setShowAccountForm] = useState(false);
  const [showJEForm,      setShowJEForm]      = useState(false);
  const [showARForm,      setShowARForm]      = useState(false);
  const [showAPForm,      setShowAPForm]      = useState(false);
  const [showRecForm,     setShowRecForm]     = useState(false);
  const [showStmForm,     setShowStmForm]     = useState(false);
  const [editingAccount,  setEditingAccount]  = useState(null);

  // Filters & search
  const [acctSearch,      setAcctSearch]      = useState('');
  const [acctTypeFilter,  setAcctTypeFilter]  = useState('');
  const [jeSearch,        setJeSearch]        = useState('');
  const [jeStatusFilter,  setJeStatusFilter]  = useState('');
  const [arSearch,        setArSearch]        = useState('');
  const [arStatusFilter,  setArStatusFilter]  = useState('');
  const [apSearch,        setApSearch]        = useState('');
  const [apStatusFilter,  setApStatusFilter]  = useState('');

  // Toggles
  const [showInactiveAccts, setShowInactiveAccts] = useState(false);
  const [showVoidedJE,      setShowVoidedJE]      = useState(false);

  const { logViewAccess, logCreate, logUpdate } = useAudit();

  useEffect(() => {
    logViewAccess('AccountsView', { module: 'Accounts' });
  }, [logViewAccess]);

  const userRole = user?.role || 'doctor';
  const can = useCallback((resource, action) => {
    if (userRole === 'admin') return true;
    const roleMap = {
      billing_manager: { chart_of_accounts: { view:true,create:true,edit:true }, accounts_receivable: { view:true,create:true,edit:true }, accounts_payable: { view:true,create:true,edit:true }, journal_entries: { view:true }, reconciliation: { view:true }, statements: { view:true,create:true } },
      doctor: { chart_of_accounts: { view:true }, accounts_receivable: { view:true }, accounts_payable: { view:true }, journal_entries: { view:true }, reconciliation: { view:true }, statements: { view:true } },
    };
    const rolePerm = roleMap[userRole] || {};
    return rolePerm[resource]?.[action] === true;
  }, [userRole]);

  const fetchData = useCallback(async (tab) => {
    setLoading(true);
    try {
      switch (tab) {
        case 'overview': {
          const [dash, accts] = await Promise.all([api.getAccountsDashboard(), api.getAccounts()]);
          setDashboard(dash);
          setAccounts(accts);
          break;
        }
        case 'accounts':
          setAccounts(await api.getAccounts());
          break;
        case 'journal': {
          const [jes, journalAccts] = await Promise.all([api.getJournalEntries(), api.getAccounts()]);
          setJournalEntries(jes);
          setAccounts(journalAccts);
          break;
        }
        case 'ar':
          setReceivables(await api.getAccountReceivables());
          break;
        case 'ap':
          setPayables(await api.getAccountPayables());
          break;
        case 'reconcile': {
          const [recs, accs] = await Promise.all([api.getReconciliations(), api.getAccounts()]);
          setReconciliations(recs);
          setAccounts(accs);
          break;
        }
        case 'statements':
          setStatements(await api.getAccountStatements());
          break;
        default: break;
      }
    } catch (err) {
      console.error('Error loading accounts data:', err);
      const t = tRef.current;
      notifyRef.current('error', t.acctFailedToLoadData || 'Failed to load data');
    } finally {
      setLoading(false);
    }
  }, [api]); // notifyRef is stable — intentionally excluded

  useEffect(() => { fetchData(activeTab); }, [activeTab, fetchData]);

  // ── Handlers ─────────────────────────────────────────────────────────────────

  const handleCreateAccount = async (form) => {
    try {
      const created = await api.createAccount(form);
      setAccounts(prev => [...prev, created]);
      setShowAccountForm(false);
      logCreate('Account', form, { module: 'Accounts' });
      addNotification('success', (t.acctAccountCreated || 'Account {number} created').replace('{number}', created.accountNumber));
    } catch (err) { addNotification('error', err.message || t.acctFailedToCreateAccount || 'Failed to create account'); }
  };

  const handleUpdateAccount = async (form) => {
    try {
      const updated = await api.updateAccount(editingAccount.id, form);
      setAccounts(prev => prev.map(a => a.id === updated.id ? updated : a));
      setEditingAccount(null);
      logUpdate('Account', editingAccount, form, { module: 'Accounts' });
      addNotification('success', t.acctAccountUpdated || 'Account updated');
    } catch (err) { addNotification('error', err.message || t.acctFailedToUpdateAccount || 'Failed to update account'); }
  };

  const handleToggleAccount = async (acct) => {
    try {
      const updated = await api.updateAccount(acct.id, { isActive: !acct.isActive });
      setAccounts(prev => prev.map(a => a.id === updated.id ? updated : a));
      addNotification('success', updated.isActive ? (t.acctAccountActivated || 'Account activated') : (t.acctAccountDeactivated || 'Account deactivated'));
    } catch (err) { addNotification('error', t.acctFailedToToggleAccount || 'Failed to toggle account status'); }
  };

  const handleCreateJE = async (form) => {
    try {
      const created = await api.createJournalEntry(form);
      setJournalEntries(prev => [created, ...prev]);
      setShowJEForm(false);
      logCreate('JournalEntry', form, { module: 'Accounts' });
      addNotification('success', (t.acctJournalEntryCreated || 'Journal entry {number} created').replace('{number}', created.entryNumber));
    } catch (err) { addNotification('error', err.message || t.acctFailedToCreateJournalEntry || 'Failed to create journal entry'); }
  };

  const handlePostJE = async (id) => {
    try {
      const updated = await api.postJournalEntry(id);
      setJournalEntries(prev => prev.map(je => je.id === id ? updated : je));
      addNotification('success', t.acctJournalEntryPosted || 'Journal entry posted');
    } catch (err) { addNotification('error', err.message || t.acctFailedToPostJournalEntry || 'Failed to post journal entry'); }
  };

  const handleVoidJE = async (id) => {
    if (!window.confirm(t.acctConfirmVoidJournalEntry || 'Void this journal entry? This action reverses all account balance changes.')) return;
    try {
      const updated = await api.voidJournalEntry(id);
      setJournalEntries(prev => prev.map(je => je.id === id ? updated : je));
      addNotification('success', t.acctJournalEntryVoided || 'Journal entry voided');
    } catch (err) { addNotification('error', err.message || t.acctFailedToVoidJournalEntry || 'Failed to void journal entry'); }
  };

  const handleCreateAR = async (form) => {
    try {
      const created = await api.createAccountReceivable(form);
      setReceivables(prev => [created, ...prev]);
      setShowARForm(false);
      logCreate('AccountReceivable', form, { module: 'Accounts' });
      addNotification('success', (t.acctARRecordCreated || 'AR record {number} created').replace('{number}', created.arNumber));
    } catch (err) { addNotification('error', err.message || t.acctFailedToCreateARRecord || 'Failed to create AR record'); }
  };

  const handleCreateAP = async (form) => {
    try {
      const created = await api.createAccountPayable(form);
      setPayables(prev => [created, ...prev]);
      setShowAPForm(false);
      logCreate('AccountPayable', form, { module: 'Accounts' });
      addNotification('success', (t.acctAPRecordCreated || 'AP record {number} created').replace('{number}', created.apNumber));
    } catch (err) { addNotification('error', err.message || t.acctFailedToCreateAPRecord || 'Failed to create AP record'); }
  };

  const handleApproveAP = async (id) => {
    try {
      const updated = await api.updateAccountPayable(id, { status: 'approved' });
      setPayables(prev => prev.map(ap => ap.id === id ? updated : ap));
      addNotification('success', t.acctAPRecordApproved || 'AP record approved');
    } catch (err) { addNotification('error', t.acctFailedToApproveAPRecord || 'Failed to approve AP record'); }
  };

  const handleCreateRec = async (form) => {
    try {
      const created = await api.createReconciliation(form);
      setReconciliations(prev => [created, ...prev]);
      setShowRecForm(false);
      addNotification('success', (t.acctReconciliationStarted || 'Reconciliation {number} started').replace('{number}', created.reconciliationNumber));
    } catch (err) { addNotification('error', err.message || t.acctFailedToStartReconciliation || 'Failed to start reconciliation'); }
  };

  const handleCompleteRec = async (id) => {
    try {
      const updated = await api.updateReconciliation(id, { status: 'completed' });
      setReconciliations(prev => prev.map(r => r.id === id ? updated : r));
      addNotification('success', t.acctReconciliationCompleted || 'Reconciliation completed');
    } catch (err) { addNotification('error', t.acctFailedToCompleteReconciliation || 'Failed to complete reconciliation'); }
  };

  const handleCreateStatement = async (form) => {
    try {
      const created = await api.createAccountStatement(form);
      setStatements(prev => [created, ...prev]);
      setShowStmForm(false);
      addNotification('success', (t.acctStatementCreated || 'Statement {number} created').replace('{number}', created.statementNumber));
    } catch (err) { addNotification('error', err.message || t.acctFailedToCreateStatement || 'Failed to create statement'); }
  };

  const handleSendStatement = async (id) => {
    try {
      const updated = await api.sendAccountStatement(id);
      setStatements(prev => prev.map(s => s.id === id ? updated : s));
      addNotification('success', t.acctStatementMarkedSent || 'Statement marked as sent');
    } catch (err) { addNotification('error', t.acctFailedToSendStatement || 'Failed to send statement'); }
  };

  // ── Filtered data ─────────────────────────────────────────────────────────────

  const filteredAccounts = accounts.filter(a => {
    if (!showInactiveAccts && !a.isActive) return false;
    if (acctTypeFilter && a.accountType !== acctTypeFilter) return false;
    if (acctSearch) {
      const q = acctSearch.toLowerCase();
      return a.accountName?.toLowerCase().includes(q) || a.accountNumber?.toLowerCase().includes(q);
    }
    return true;
  });

  const filteredJE = journalEntries.filter(je => {
    if (!showVoidedJE && je.status === 'voided') return false;
    if (jeStatusFilter && je.status !== jeStatusFilter) return false;
    if (jeSearch) {
      const q = jeSearch.toLowerCase();
      return je.entryNumber?.toLowerCase().includes(q) || je.description?.toLowerCase().includes(q);
    }
    return true;
  });

  const filteredAR = receivables.filter(r => {
    if (arStatusFilter && r.status !== arStatusFilter) return false;
    if (arSearch) {
      const q = arSearch.toLowerCase();
      return r.arNumber?.toLowerCase().includes(q) || r.patientName?.toLowerCase().includes(q);
    }
    return true;
  });

  const filteredAP = payables.filter(p => {
    if (apStatusFilter && p.status !== apStatusFilter) return false;
    if (apSearch) {
      const q = apSearch.toLowerCase();
      return p.apNumber?.toLowerCase().includes(q) || p.vendorName?.toLowerCase().includes(q);
    }
    return true;
  });

  // ── Tab renderers ─────────────────────────────────────────────────────────────

  const renderOverview = () => (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard label={t.acctTotalAR || 'Total AR'} value={formatCurrency(dashboard?.totalAR || 0, currency)} sub={(t.acctOpenRecordsCount || '{count} open records').replace('{count}', dashboard?.arCount || 0)} icon={TrendingUp} color="bg-blue-100 text-blue-600" />
        <StatCard label={t.acctTotalAP || 'Total AP'} value={formatCurrency(dashboard?.totalAP || 0, currency)} sub={(t.acctPendingCount || '{count} pending').replace('{count}', dashboard?.apCount || 0)} icon={TrendingDown} color="bg-red-100 text-red-600" />
        <StatCard label={t.acctCashBalance || 'Cash Balance'} value={formatCurrency(dashboard?.cashBalance || 0, currency)} icon={Wallet} color="bg-green-100 text-green-600" />
        <StatCard label={t.acctDraftEntries || 'Draft Entries'} value={dashboard?.draftJournalEntries || 0} sub={t.acctPendingPosting || 'pending posting'} icon={FileText} color="bg-yellow-100 text-yellow-600" />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className={`rounded-xl border p-5 ${theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-gray-200'}`}>
          <h3 className={`font-semibold mb-4 flex items-center gap-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}><Activity size={16} />{t.quickActions || 'Quick Actions'}</h3>
          <div className="grid grid-cols-2 gap-3">
            {[
              { label: t.acctNewJournalEntry || 'New Journal Entry', icon: FileText, tab: 'journal', form: () => setShowJEForm(true) },
              { label: t.acctNewARRecord || 'New AR Record',     icon: TrendingUp, tab: 'ar',     form: () => setShowARForm(true) },
              { label: t.acctNewAPRecord || 'New AP Record',     icon: TrendingDown, tab: 'ap',   form: () => setShowAPForm(true) },
              { label: t.acctNewStatement || 'New Statement',     icon: Receipt, tab: 'statements', form: () => setShowStmForm(true) },
            ].map(a => (
              <button key={a.label} onClick={() => { setActiveTab(a.tab); setTimeout(() => a.form(), 200); }}
                className={`flex items-center gap-2 p-3 rounded-lg border transition-colors text-sm ${
                  theme === 'dark'
                    ? 'border-slate-600 text-slate-300 hover:border-emerald-500 hover:bg-emerald-900/20'
                    : 'border-gray-200 text-gray-700 hover:border-emerald-400 hover:bg-emerald-50'
                }`}>
                <a.icon size={16} className="text-emerald-500" />{a.label}
              </button>
            ))}
          </div>
        </div>
        <div className={`rounded-xl border p-5 ${theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-gray-200'}`}>
          <h3 className={`font-semibold mb-4 flex items-center gap-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}><BookOpen size={16} />{t.acctAccountSummary || 'Account Summary'}</h3>
          <div className="space-y-2">
            {['asset','liability','equity','revenue','expense'].map(type => {
              const pluralLabels = {
                asset:     t.acctAssets || 'Assets',
                liability: t.acctLiabilities || 'Liabilities',
                equity:    t.acctTypeEquity || 'Equity',
                revenue:   t.acctTypeRevenue || 'Revenue',
                expense:   t.acctExpenses || 'Expenses',
              };
              const typeAccts = accounts.filter(a => a.accountType === type && a.isActive);
              const total = typeAccts.reduce((s, a) => s + parseFloat(a.currentBalance || 0), 0);
              return (
                <div key={type} className={`flex items-center justify-between py-1.5 border-b last:border-0 ${theme === 'dark' ? 'border-slate-700' : 'border-gray-100'}`}>
                  <span className={`text-sm capitalize ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{pluralLabels[type] || `${type}s`} ({typeAccts.length})</span>
                  <span className={`text-sm font-semibold ${type === 'expense' || type === 'liability' ? 'text-red-700 dark:text-red-400' : 'text-green-700 dark:text-green-400'}`}>{formatCurrency(total, currency)}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div className={`rounded-xl border p-5 ${theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-gray-200'}`}>
        <h3 className={`font-semibold mb-3 flex items-center gap-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}><Layers size={16} />{t.acctModuleIntegrations || 'Module Integrations'}</h3>
        <div className="flex flex-wrap gap-3">
          {[
            { label: t.acctRcmClaims || 'RCM / Claims',       count: accounts.filter(a => a.linkedToClaims).length,  color: 'bg-yellow-100 text-yellow-700 border-yellow-200' },
            { label: t.billing || 'Billing',            count: accounts.filter(a => a.linkedToBilling).length, color: 'bg-blue-100 text-blue-700 border-blue-200' },
            { label: t.accountsReceivable || 'Accounts Receivable',count: accounts.filter(a => a.linkedToAr).length,      color: 'bg-green-100 text-green-700 border-green-200' },
            { label: t.accountsPayable || 'Accounts Payable',   count: accounts.filter(a => a.linkedToAp).length,      color: 'bg-red-100 text-red-700 border-red-200' },
          ].map(b => (
            <div key={b.label} className={`px-4 py-2 rounded-full border text-sm font-medium ${b.color}`}>
              {b.label}: {(t.acctAccountsCount || '{count} accounts').replace('{count}', b.count)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );

  const renderChartOfAccounts = () => (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-48">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <Input className="pl-8" placeholder={t.acctSearchAccounts || 'Search accounts…'} value={acctSearch} onChange={e => setAcctSearch(e.target.value)} />
        </div>
        <Select className="w-44" value={acctTypeFilter} onChange={e => setAcctTypeFilter(e.target.value)}>
          <option value="">{t.allTypes || 'All Types'}</option>
          {['asset','liability','equity','revenue','expense','contra_asset','contra_liability','contra_revenue'].map(typ => (
            <option key={typ} value={typ}>{ACCOUNT_TYPE_LABELS[typ] || typ.replace(/_/g,' ')}</option>
          ))}
        </Select>
        <Toggle value={showInactiveAccts} onChange={setShowInactiveAccts} label={t.acctShowInactive || 'Show Inactive'} />
        {can('chart_of_accounts','create') && (
          <Btn variant="primary" icon={Plus} onClick={() => setShowAccountForm(true)}>{t.acctNewAccount || 'New Account'}</Btn>
        )}
      </div>

      <Table theme={theme} headers={['#', t.accountName || 'Account Name', t.type || 'Type', t.acctSubtype || 'Subtype', t.balance || 'Balance', t.integrations || 'Integrations', t.status || 'Status', t.actions || 'Actions']}
        empty={filteredAccounts.length === 0 ? (t.acctNoAccountsFound || 'No accounts found') : null}>
        {filteredAccounts.map(acct => (
          <tr key={acct.id} className={theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-50'}>
            <td className={`px-4 py-3 font-mono text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{acct.accountNumber}</td>
            <td className="px-4 py-3">
              <div className={`font-medium text-sm ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{acct.accountName}</div>
              {acct.parentName && <div className="text-xs text-gray-400">↳ {acct.parentName}</div>}
            </td>
            <td className={`px-4 py-3 text-xs capitalize ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{ACCOUNT_TYPE_LABELS[acct.accountType] || acct.accountType?.replace(/_/g,' ')}</td>
            <td className={`px-4 py-3 text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>{acct.accountSubtype?.replace(/_/g,' ') || '—'}</td>
            <td className="px-4 py-3 text-sm font-medium">
              <span className={parseFloat(acct.currentBalance) < 0 ? 'text-red-600' : theme === 'dark' ? 'text-white' : 'text-gray-900'}>
                {formatCurrency(acct.currentBalance || 0, currency)}
              </span>
            </td>
            <td className="px-4 py-3">
              <div className="flex gap-1 flex-wrap">
                {acct.linkedToAr      && <span className="px-1.5 py-0.5 text-xs bg-green-100 text-green-700 rounded">{t.acctArShort || 'AR'}</span>}
                {acct.linkedToAp      && <span className="px-1.5 py-0.5 text-xs bg-red-100 text-red-700 rounded">{t.acctApShort || 'AP'}</span>}
                {acct.linkedToBilling && <span className="px-1.5 py-0.5 text-xs bg-blue-100 text-blue-700 rounded">{t.billing || 'Billing'}</span>}
                {acct.linkedToClaims  && <span className="px-1.5 py-0.5 text-xs bg-yellow-100 text-yellow-700 rounded">RCM</span>}
              </div>
            </td>
            <td className="px-4 py-3">
              <Toggle value={acct.isActive} onChange={() => can('chart_of_accounts','edit') && handleToggleAccount(acct)} disabled={acct.isSystem} />
            </td>
            <td className="px-4 py-3">
              {can('chart_of_accounts','edit') && !acct.isSystem && (
                <Btn variant="ghost" size="xs" icon={Edit} onClick={() => setEditingAccount(acct)} />
              )}
            </td>
          </tr>
        ))}
      </Table>
    </div>
  );

  const renderJournal = () => (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-48">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <Input className="pl-8" placeholder={t.acctSearchJournalEntries || 'Search journal entries…'} value={jeSearch} onChange={e => setJeSearch(e.target.value)} />
        </div>
        <Select className="w-36" value={jeStatusFilter} onChange={e => setJeStatusFilter(e.target.value)}>
          <option value="">{t.allStatuses || 'All Statuses'}</option>
          {['draft','posted','voided','reversed'].map(s => <option key={s} value={s}>{STATUS_LABELS[s] || s}</option>)}
        </Select>
        <Toggle value={showVoidedJE} onChange={setShowVoidedJE} label={t.acctShowVoided || 'Show Voided'} />
        {can('journal_entries','create') && (
          <Btn variant="primary" icon={Plus} onClick={() => setShowJEForm(true)}>{t.acctNewEntry || 'New Entry'}</Btn>
        )}
      </div>

      <Table theme={theme} headers={[t.acctEntryNumber || 'Entry #', t.date || 'Date', t.type || 'Type', t.description || 'Description', t.debit || 'Debit', t.credit || 'Credit', t.acctRef || 'Ref', t.status || 'Status', t.actions || 'Actions']}
        empty={filteredJE.length === 0 ? (t.acctNoJournalEntriesFound || 'No journal entries found') : null}>
        {filteredJE.map(je => (
          <tr key={je.id} className={theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-50'}>
            <td className={`px-4 py-3 font-mono text-xs ${theme === 'dark' ? 'text-slate-300' : ''}`}>{je.entryNumber}</td>
            <td className={`px-4 py-3 text-sm ${theme === 'dark' ? 'text-slate-300' : ''}`}>{formatDate(je.entryDate)}</td>
            <td className={`px-4 py-3 text-xs capitalize ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>{ENTRY_TYPE_LABELS[je.entryType] || je.entryType?.replace(/_/g,' ')}</td>
            <td className={`px-4 py-3 text-sm max-w-48 truncate ${theme === 'dark' ? 'text-slate-300' : ''}`}>{je.description}</td>
            <td className="px-4 py-3 text-sm font-medium text-green-600">{formatCurrency(je.totalDebit, currency)}</td>
            <td className="px-4 py-3 text-sm font-medium text-red-500">{formatCurrency(je.totalCredit, currency)}</td>
            <td className={`px-4 py-3 text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>{je.referenceNumber || '—'}</td>
            <td className="px-4 py-3"><Badge status={je.status} /></td>
            <td className="px-4 py-3">
              <div className="flex gap-1">
                {je.status === 'draft' && can('journal_entries','approve') && (
                  <Btn variant="success" size="xs" icon={Check} onClick={() => handlePostJE(je.id)}>{t.acctPost || 'Post'}</Btn>
                )}
                {['draft','posted'].includes(je.status) && can('journal_entries','delete') && (
                  <Btn variant="ghost" size="xs" icon={XCircle} onClick={() => handleVoidJE(je.id)} />
                )}
              </div>
            </td>
          </tr>
        ))}
      </Table>
    </div>
  );

  const renderAR = () => (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-48">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <Input className="pl-8" placeholder={t.acctSearchARRecords || 'Search AR records…'} value={arSearch} onChange={e => setArSearch(e.target.value)} />
        </div>
        <Select className="w-36" value={arStatusFilter} onChange={e => setArStatusFilter(e.target.value)}>
          <option value="">{t.allStatuses || 'All Statuses'}</option>
          {['open','partial','paid','written_off','disputed','collections'].map(s => <option key={s} value={s}>{STATUS_LABELS[s] || s}</option>)}
        </Select>
        {can('accounts_receivable','create') && (
          <Btn variant="primary" icon={Plus} onClick={() => setShowARForm(true)}>{t.acctNewARRecord || 'New AR Record'}</Btn>
        )}
      </div>

      <div className="grid grid-cols-3 md:grid-cols-6 gap-3">
        {[
          { label: 'Current', key: 'current' }, { label: '1-30 Days', key: 'days1_30' },
          { label: '31-60 Days', key: 'days31_60' }, { label: '61-90 Days', key: 'days61_90' },
          { label: '91-120 Days', key: 'days91_120' }, { label: '120+ Days', key: 'days120Plus' },
        ].map(b => {
          const total = filteredAR.filter(r => r.agingBucket === b.key || (!r.agingBucket && b.key === 'current'))
            .reduce((s, r) => s + parseFloat(r.balanceDue || 0), 0);
          return (
            <div key={b.key} className={`rounded-lg border p-3 text-center ${theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-gray-200'}`}>
              <p className={`text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>{AGING_LABELS[b.key] || b.label}</p>
              <p className={`font-bold text-sm mt-1 ${theme === 'dark' ? 'text-white' : ''}`}>{formatCurrency(total, currency)}</p>
            </div>
          );
        })}
      </div>

      <Table theme={theme} headers={[t.acctArNumber || 'AR #', t.type || 'Type', t.acctPatientPayer || 'Patient/Payer', t.acctOriginal || 'Original', t.paid || 'Paid', t.balance || 'Balance', t.dueDate || 'Due Date', t.acctAging || 'Aging', t.status || 'Status', t.actions || 'Actions']}
        empty={filteredAR.length === 0 ? (t.acctNoARRecordsFound || 'No AR records found') : null}>
        {filteredAR.map(ar => (
          <tr key={ar.id} className={theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-50'}>
            <td className={`px-4 py-3 font-mono text-xs ${theme === 'dark' ? 'text-slate-300' : ''}`}>{ar.arNumber}</td>
            <td className={`px-4 py-3 text-xs capitalize ${theme === 'dark' ? 'text-slate-400' : ''}`}>{PARTY_TYPE_LABELS[ar.arType] || ar.arType}</td>
            <td className={`px-4 py-3 text-sm ${theme === 'dark' ? 'text-slate-300' : ''}`}>{ar.patientName || ar.payerName || '—'}</td>
            <td className={`px-4 py-3 text-sm ${theme === 'dark' ? 'text-slate-300' : ''}`}>{formatCurrency(ar.originalAmount, currency)}</td>
            <td className="px-4 py-3 text-sm text-green-500">{formatCurrency(ar.paidAmount || 0, currency)}</td>
            <td className="px-4 py-3 text-sm font-medium text-red-500">{formatCurrency(ar.balanceDue || 0, currency)}</td>
            <td className={`px-4 py-3 text-sm ${theme === 'dark' ? 'text-slate-300' : ''}`}>{formatDate(ar.dueDate)}</td>
            <td className={`px-4 py-3 text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>{AGING_LABELS[ar.agingBucket || 'current'] || ar.agingBucket?.replace(/_/g,' ')}</td>
            <td className="px-4 py-3"><Badge status={ar.status} /></td>
            <td className="px-4 py-3">
              {can('accounts_receivable','edit') && (
                <Btn variant="ghost" size="xs" icon={Edit} onClick={() => {}} />
              )}
            </td>
          </tr>
        ))}
      </Table>
    </div>
  );

  const renderAP = () => (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-48">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <Input className="pl-8" placeholder={t.acctSearchAPRecords || 'Search AP records…'} value={apSearch} onChange={e => setApSearch(e.target.value)} />
        </div>
        <Select className="w-36" value={apStatusFilter} onChange={e => setApStatusFilter(e.target.value)}>
          <option value="">{t.allStatuses || 'All Statuses'}</option>
          {['pending','approved','partial','paid','voided','disputed'].map(s => <option key={s} value={s}>{STATUS_LABELS[s] || s}</option>)}
        </Select>
        {can('accounts_payable','create') && (
          <Btn variant="primary" icon={Plus} onClick={() => setShowAPForm(true)}>{t.acctNewAPRecord || 'New AP Record'}</Btn>
        )}
      </div>

      <Table theme={theme} headers={[t.acctApNumber || 'AP #', t.type || 'Type', t.acctVendor || 'Vendor', t.acctInvoiceAmt || 'Invoice Amt', t.balance || 'Balance', t.acctInvoiceDate || 'Invoice Date', t.dueDate || 'Due Date', t.status || 'Status', t.actions || 'Actions']}
        empty={filteredAP.length === 0 ? (t.acctNoAPRecordsFound || 'No AP records found') : null}>
        {filteredAP.map(ap => (
          <tr key={ap.id} className={theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-50'}>
            <td className={`px-4 py-3 font-mono text-xs ${theme === 'dark' ? 'text-slate-300' : ''}`}>{ap.apNumber}</td>
            <td className={`px-4 py-3 text-xs capitalize ${theme === 'dark' ? 'text-slate-400' : ''}`}>{PARTY_TYPE_LABELS[ap.apType] || ap.apType}</td>
            <td className={`px-4 py-3 text-sm font-medium ${theme === 'dark' ? 'text-white' : ''}`}>{ap.vendorName}</td>
            <td className={`px-4 py-3 text-sm ${theme === 'dark' ? 'text-slate-300' : ''}`}>{formatCurrency(ap.invoiceAmount, currency)}</td>
            <td className="px-4 py-3 text-sm font-medium text-red-500">{formatCurrency(ap.balanceDue || 0, currency)}</td>
            <td className={`px-4 py-3 text-sm ${theme === 'dark' ? 'text-slate-300' : ''}`}>{formatDate(ap.invoiceDate)}</td>
            <td className={`px-4 py-3 text-sm ${theme === 'dark' ? 'text-slate-300' : ''}`}>{formatDate(ap.dueDate)}</td>
            <td className="px-4 py-3"><Badge status={ap.status} /></td>
            <td className="px-4 py-3">
              <div className="flex gap-1">
                {ap.status === 'pending' && can('accounts_payable','approve') && (
                  <Btn variant="success" size="xs" icon={Check} onClick={() => handleApproveAP(ap.id)}>{t.acctApprove || 'Approve'}</Btn>
                )}
                {can('accounts_payable','edit') && (
                  <Btn variant="ghost" size="xs" icon={Edit} onClick={() => {}} />
                )}
              </div>
            </td>
          </tr>
        ))}
      </Table>
    </div>
  );

  const renderReconciliation = () => (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <div className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>{(t.acctReconciliationsCount || '{count} reconciliation(s)').replace('{count}', reconciliations.length)}</div>
        {can('reconciliation','create') && (
          <Btn variant="primary" icon={Plus} onClick={() => setShowRecForm(true)}>{t.acctStartReconciliation || 'Start Reconciliation'}</Btn>
        )}
      </div>

      <Table theme={theme} headers={[t.acctRecNumber || 'Rec #', t.acctAccount || 'Account', t.type || 'Type', t.acctPeriod || 'Period', t.acctStatementBal || 'Statement Bal', t.acctSystemBal || 'System Bal', t.discrepancy || 'Discrepancy', t.status || 'Status', t.actions || 'Actions']}
        empty={reconciliations.length === 0 ? (t.acctNoReconciliationsFound || 'No reconciliations found') : null}>
        {reconciliations.map(rec => (
          <tr key={rec.id} className={theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-50'}>
            <td className={`px-4 py-3 font-mono text-xs ${theme === 'dark' ? 'text-slate-300' : ''}`}>{rec.reconciliationNumber}</td>
            <td className={`px-4 py-3 text-sm ${theme === 'dark' ? 'text-slate-300' : ''}`}>{rec.accountName}</td>
            <td className={`px-4 py-3 text-xs capitalize ${theme === 'dark' ? 'text-slate-400' : ''}`}>{PARTY_TYPE_LABELS[rec.reconciliationType] || rec.reconciliationType}</td>
            <td className={`px-4 py-3 text-xs ${theme === 'dark' ? 'text-slate-400' : ''}`}>{formatDate(rec.periodStart)} – {formatDate(rec.periodEnd)}</td>
            <td className={`px-4 py-3 text-sm ${theme === 'dark' ? 'text-slate-300' : ''}`}>{formatCurrency(rec.statementBalance, currency)}</td>
            <td className={`px-4 py-3 text-sm ${theme === 'dark' ? 'text-slate-300' : ''}`}>{formatCurrency(rec.systemBalance, currency)}</td>
            <td className="px-4 py-3 text-sm font-medium">
              <span className={Math.abs(parseFloat(rec.discrepancyAmount || 0)) < 0.01 ? 'text-green-500' : 'text-red-500'}>
                {formatCurrency(rec.discrepancyAmount || 0, currency)}
              </span>
            </td>
            <td className="px-4 py-3"><Badge status={rec.status} /></td>
            <td className="px-4 py-3">
              {rec.status === 'in_progress' && can('reconciliation','approve') && (
                <Btn variant="success" size="xs" icon={CheckCircle} onClick={() => handleCompleteRec(rec.id)}>{t.acctComplete || 'Complete'}</Btn>
              )}
            </td>
          </tr>
        ))}
      </Table>
    </div>
  );

  const renderStatements = () => (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <div className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>{(t.acctStatementsCount || '{count} statement(s)').replace('{count}', statements.length)}</div>
        {can('statements','create') && (
          <Btn variant="primary" icon={Plus} onClick={() => setShowStmForm(true)}>{t.acctNewStatement || 'New Statement'}</Btn>
        )}
      </div>

      <Table theme={theme} headers={[t.acctStmtNumber || 'Stmt #', t.type || 'Type', t.acctRecipient || 'Recipient', t.acctPeriod || 'Period', t.acctPrevBal || 'Prev Bal', t.acctCharges || 'Charges', t.payments || 'Payments', t.balance || 'Balance', t.status || 'Status', t.actions || 'Actions']}
        empty={statements.length === 0 ? (t.acctNoStatementsFound || 'No statements found') : null}>
        {statements.map(s => (
          <tr key={s.id} className={theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-50'}>
            <td className={`px-4 py-3 font-mono text-xs ${theme === 'dark' ? 'text-slate-300' : ''}`}>{s.statementNumber}</td>
            <td className={`px-4 py-3 text-xs capitalize ${theme === 'dark' ? 'text-slate-400' : ''}`}>{PARTY_TYPE_LABELS[s.statementType] || s.statementType}</td>
            <td className={`px-4 py-3 text-sm ${theme === 'dark' ? 'text-slate-300' : ''}`}>{s.patientName || s.payerName || s.recipientName || '—'}</td>
            <td className={`px-4 py-3 text-xs ${theme === 'dark' ? 'text-slate-400' : ''}`}>{formatDate(s.periodStart)} – {formatDate(s.periodEnd)}</td>
            <td className={`px-4 py-3 text-sm ${theme === 'dark' ? 'text-slate-300' : ''}`}>{formatCurrency(s.previousBalance, currency)}</td>
            <td className="px-4 py-3 text-sm text-red-500">{formatCurrency(s.charges, currency)}</td>
            <td className="px-4 py-3 text-sm text-green-500">{formatCurrency(s.payments, currency)}</td>
            <td className={`px-4 py-3 text-sm font-bold ${theme === 'dark' ? 'text-white' : ''}`}>{formatCurrency(s.currentBalance, currency)}</td>
            <td className="px-4 py-3"><Badge status={s.status} /></td>
            <td className="px-4 py-3">
              <div className="flex gap-1">
                {s.status === 'draft' && can('statements','edit') && (
                  <Btn variant="primary" size="xs" icon={Send} onClick={() => handleSendStatement(s.id)}>{t.acctSend || 'Send'}</Btn>
                )}
                {can('statements','export') && (
                  <Btn variant="ghost" size="xs" icon={Printer} onClick={() => {}} />
                )}
              </div>
            </td>
          </tr>
        ))}
      </Table>
    </div>
  );

  const tabContent = {
    overview:   renderOverview,
    accounts:   renderChartOfAccounts,
    journal:    renderJournal,
    ar:         renderAR,
    ap:         renderAP,
    reconcile:  renderReconciliation,
    statements: renderStatements,
  };

  return (
    <div className={`flex flex-col h-full ${theme === 'dark' ? 'bg-slate-950' : 'bg-gray-50'}`}>
      {/* Header */}
      <div className={`border-b px-6 py-4 ${theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-gray-200'}`}>
        <div className="flex items-center justify-end">
          <button
            onClick={() => fetchData(activeTab)}
            disabled={loading}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg transition-colors ${
              theme === 'dark'
                ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            {loading ? `${t.loading || 'Loading'}…` : (t.refresh || 'Refresh')}
          </button>
        </div>

        {/* Tabs — the app shell's secondary pane replaces these when present */}
        {!tabsInShell && (
        <div className={`flex items-center gap-1 p-1 rounded-xl mt-4 w-fit ${theme === 'dark' ? 'bg-slate-800' : 'bg-gray-200'}`}>
          {TABS.map(tab => (
            <button key={tab.id} onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
                activeTab === tab.id
                  ? 'bg-emerald-700 text-white shadow-sm'
                  : theme === 'dark'
                    ? 'text-slate-400 hover:text-white'
                    : 'text-gray-600 hover:text-gray-900'
              }`}>
              <tab.icon size={14} />{TAB_LABELS[tab.id] || tab.label}
            </button>
          ))}
        </div>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-6">
        {loading ? (
          <div className={`flex items-center justify-center h-48 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
            <RefreshCw size={24} className="animate-spin mr-2" /> {t.loading || 'Loading'}…
          </div>
        ) : tabContent[activeTab]?.()}
      </div>

      {/* Modals */}
      {showAccountForm && (
        <Modal title={t.acctNewAccount || 'New Account'} onClose={() => setShowAccountForm(false)}>
          <AccountForm accounts={accounts} onSave={handleCreateAccount} onClose={() => setShowAccountForm(false)} />
        </Modal>
      )}
      {editingAccount && (
        <Modal title={(t.acctEditAccountTitle || 'Edit Account — {number}').replace('{number}', editingAccount.accountNumber)} onClose={() => setEditingAccount(null)}>
          <AccountForm accounts={accounts} initial={editingAccount} onSave={handleUpdateAccount} onClose={() => setEditingAccount(null)} />
        </Modal>
      )}
      {showJEForm && (
        <Modal title={t.acctNewJournalEntry || 'New Journal Entry'} wide onClose={() => setShowJEForm(false)}>
          <JournalEntryForm accounts={accounts} onSave={handleCreateJE} onClose={() => setShowJEForm(false)} currency={currency} />
        </Modal>
      )}
      {showARForm && (
        <Modal title={t.acctNewARRecordTitle || 'New Accounts Receivable Record'} onClose={() => setShowARForm(false)}>
          <ARForm accounts={accounts} onSave={handleCreateAR} onClose={() => setShowARForm(false)} />
        </Modal>
      )}
      {showAPForm && (
        <Modal title={t.acctNewAPRecordTitle || 'New Accounts Payable Record'} onClose={() => setShowAPForm(false)}>
          <APForm accounts={accounts} onSave={handleCreateAP} onClose={() => setShowAPForm(false)} />
        </Modal>
      )}
      {showRecForm && (
        <Modal title={t.acctStartReconciliation || 'Start Reconciliation'} onClose={() => setShowRecForm(false)}>
          <ReconciliationForm accounts={accounts} onSave={handleCreateRec} onClose={() => setShowRecForm(false)} />
        </Modal>
      )}
      {showStmForm && (
        <Modal title={t.acctNewStatement || 'New Statement'} onClose={() => setShowStmForm(false)}>
          <StatementForm onSave={handleCreateStatement} onClose={() => setShowStmForm(false)} currency={currency} />
        </Modal>
      )}
    </div>
  );
}
