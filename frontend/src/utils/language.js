// Interface language: which one to show, and remembering a visitor's choice.
//
// Order of precedence:
//   1. a signed-in user's profile language (applied by AppContext after login)
//   2. a language the visitor picked in a public-page footer (saved below)
//   3. the browser's preferred languages, first supported match
//   4. English
//
// The choice is also written to a cookie so the server-rendered public practice
// profile (/p/<slug>) and the static pages can show the same language.

export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'ar', label: 'العربية', dir: 'rtl' },
];

const CODES = SUPPORTED_LANGUAGES.map((l) => l.code);
const NAMES = { english: 'en', spanish: 'es', french: 'fr', german: 'de', arabic: 'ar' };
const STORAGE_KEY = 'aureoncare.language';
const COOKIE_NAME = 'aureoncare_lang';

/** 'es-MX', 'ES', 'Spanish' -> 'es'; anything unsupported -> null. */
export const normalizeLanguage = (value) => {
  if (!value) return null;
  const raw = String(value).trim().toLowerCase();
  if (NAMES[raw]) return NAMES[raw];
  const code = raw.split(/[-_]/)[0];
  return CODES.includes(code) ? code : null;
};

export const isRtl = (code) => SUPPORTED_LANGUAGES.find((l) => l.code === code)?.dir === 'rtl';

export const detectBrowserLanguage = () => {
  if (typeof navigator === 'undefined') return null;
  const list = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
  for (const l of list) {
    const code = normalizeLanguage(l);
    if (code) return code;
  }
  return null;
};

export const getSavedLanguage = () => {
  try {
    const saved = normalizeLanguage(window.localStorage.getItem(STORAGE_KEY));
    if (saved) return saved;
  } catch {
    // storage blocked (private mode, sandboxed frame): fall back to the cookie
  }
  try {
    const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE_NAME}=([^;]+)`));
    return m ? normalizeLanguage(decodeURIComponent(m[1])) : null;
  } catch {
    return null;
  }
};

export const saveLanguage = (code) => {
  const lang = normalizeLanguage(code);
  if (!lang) return;
  try { window.localStorage.setItem(STORAGE_KEY, lang); } catch { /* storage blocked */ }
  try {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${COOKIE_NAME}=${lang}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  } catch { /* cookies blocked */ }
};

export const getInitialLanguage = () => getSavedLanguage() || detectBrowserLanguage() || 'en';

// The language currently on screen, for code that cannot use React context
// (class components, plain helpers). AppContext keeps it up to date.
let current = null;
export const setCurrentLanguage = (code) => { current = normalizeLanguage(code) || current; };
export const getCurrentLanguage = () => current || getInitialLanguage();
