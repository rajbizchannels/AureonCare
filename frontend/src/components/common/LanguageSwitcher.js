import React from 'react';
import { Globe } from 'lucide-react';
import { getTranslations } from '../../config/translations';
import { useOptionalApp } from '../../context/AppContext';
import { SUPPORTED_LANGUAGES } from '../../utils/language';

// Language picker for pages shown before sign-in. Each language is listed by its own
// name so a visitor can find theirs whatever is currently on screen.
const LanguageSwitcher = ({ theme = 'light', className = '' }) => {
  const app = useOptionalApp();
  const language = app?.language || 'en';
  const t = getTranslations(language);
  const dark = theme === 'dark';

  return (
    <label className={`inline-flex items-center gap-2 text-sm ${dark ? 'text-slate-300' : 'text-gray-600'} ${className}`}>
      <Globe className="w-4 h-4" aria-hidden="true" />
      <span className="sr-only">{t.language || 'Language'}</span>
      <select
        value={language}
        onChange={(e) => app?.chooseLanguage?.(e.target.value)}
        aria-label={t.language || 'Language'}
        className={`rounded-md border px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-cyan-500 ${
          dark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-gray-300 text-gray-800'
        }`}
      >
        {SUPPORTED_LANGUAGES.map((l) => (
          <option key={l.code} value={l.code} lang={l.code}>{l.label}</option>
        ))}
      </select>
    </label>
  );
};

export default LanguageSwitcher;
