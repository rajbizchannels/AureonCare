import {
  normalizeLanguage, detectBrowserLanguage, getInitialLanguage, saveLanguage, getSavedLanguage, isRtl,
} from './language';

const setBrowserLanguages = (languages) => {
  Object.defineProperty(window.navigator, 'languages', { value: languages, configurable: true });
  Object.defineProperty(window.navigator, 'language', { value: languages[0], configurable: true });
};

beforeEach(() => {
  window.localStorage.clear();
  document.cookie = 'aureoncare_lang=; Path=/; Max-Age=0';
  setBrowserLanguages(['en-US']);
});

test('normalizes codes, regional tags and profile names', () => {
  expect(normalizeLanguage('es-MX')).toBe('es');
  expect(normalizeLanguage('FR')).toBe('fr');
  expect(normalizeLanguage('German')).toBe('de');
  expect(normalizeLanguage('ja')).toBeNull();
  expect(normalizeLanguage('')).toBeNull();
});

test('picks the first supported browser language', () => {
  setBrowserLanguages(['ja-JP', 'de-AT', 'en']);
  expect(detectBrowserLanguage()).toBe('de');
  setBrowserLanguages(['ja-JP', 'zh']);
  expect(detectBrowserLanguage()).toBeNull();
  expect(getInitialLanguage()).toBe('en');
});

test('a saved choice beats the browser language', () => {
  setBrowserLanguages(['fr-FR']);
  expect(getInitialLanguage()).toBe('fr');
  saveLanguage('ar');
  expect(getSavedLanguage()).toBe('ar');
  expect(getInitialLanguage()).toBe('ar');
  expect(document.cookie).toMatch(/aureoncare_lang=ar/);
});

test('the cookie alone (set by a static or server-rendered page) is honoured', () => {
  document.cookie = 'aureoncare_lang=es; Path=/';
  expect(getInitialLanguage()).toBe('es');
});

test('only Arabic is right-to-left', () => {
  expect(isRtl('ar')).toBe(true);
  expect(isRtl('en')).toBe(false);
});
