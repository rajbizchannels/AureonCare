import React from 'react';
import { useOptionalApp } from '../../context/AppContext';
import { isRtl } from '../../utils/language';
import LanguageSwitcher from '../common/LanguageSwitcher';

// Wraps every page shown before sign-in: sets the reading direction for the current
// language (right-to-left for Arabic) and adds a footer with the language picker.
// The page itself keeps its own full-height layout; index.css trims that height by the
// footer's so the picker stays on screen without scrolling.
const PublicPageShell = ({ theme = 'light', children }) => {
  const language = useOptionalApp()?.language || 'en';
  const dark = theme === 'dark';

  return (
    <div dir={isRtl(language) ? 'rtl' : 'ltr'} lang={language} className={dark ? 'bg-slate-950' : 'bg-gray-50'}>
      <div className="public-page-content">{children}</div>
      <footer
        className={`public-page-footer flex items-center justify-center px-4 border-t ${
          dark ? 'bg-slate-950 border-slate-800' : 'bg-gray-50 border-gray-200'
        }`}
      >
        <LanguageSwitcher theme={theme} />
      </footer>
    </div>
  );
};

export default PublicPageShell;
