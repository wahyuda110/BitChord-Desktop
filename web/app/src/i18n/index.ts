import { create } from 'zustand';
import {
  APP_LANGUAGES,
  EN_MESSAGES,
  TRANSLATIONS,
  type AppLanguageCode,
  type AppLanguageMeta,
  type TranslationKey,
} from './translations';

export { APP_LANGUAGES, type AppLanguageCode, type AppLanguageMeta, type TranslationKey };

const STORAGE_KEY = 'bitchord:lang';
const VALID_CODES = new Set<string>(APP_LANGUAGES.map((l) => l.code));

const listeners = new Set<(lang: AppLanguageCode) => void>();

export function onLanguageChange(fn: (lang: AppLanguageCode) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function loadInitialLanguage(): AppLanguageCode {
  try {
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (stored && VALID_CODES.has(stored)) {
      return stored as AppLanguageCode;
    }
  } catch {
    // Ignore storage access failures.
  }
  // Strictly default to English unless the user explicitly chose another language.
  return 'en';
}

function applyDocumentDirection(code: AppLanguageCode): void {
  if (typeof document === 'undefined') return;
  const meta = APP_LANGUAGES.find((l) => l.code === code);
  document.documentElement.lang = code;
  document.documentElement.dir = meta?.rtl ? 'rtl' : 'ltr';
}

export function getAppLanguageMeta(code: AppLanguageCode): AppLanguageMeta {
  return APP_LANGUAGES.find((l) => l.code === code) ?? APP_LANGUAGES[0]!;
}

export function translate(
  lang: AppLanguageCode,
  key: TranslationKey,
  vars?: Record<string, string | number>,
): string {
  const dict = TRANSLATIONS[lang];
  let raw = dict?.[key] ?? EN_MESSAGES[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      raw = raw.replaceAll(`{${k}}`, String(v));
    }
  }
  return raw;
}

interface I18nState {
  lang: AppLanguageCode;
  setLang: (code: AppLanguageCode) => void;
}

const initialLang = loadInitialLanguage();
applyDocumentDirection(initialLang);

export const useI18n = create<I18nState>()((set, get) => ({
  lang: initialLang,
  setLang(code) {
    if (!VALID_CODES.has(code) || get().lang === code) return;
    try {
      localStorage.setItem(STORAGE_KEY, code);
    } catch {
      // Ignore storage quota issues.
    }
    applyDocumentDirection(code);
    set({ lang: code });
    for (const fn of listeners) {
      try {
        fn(code);
      } catch {
        // Ignore subscriber errors.
      }
    }
  },
}));

export function getAppLanguage(): AppLanguageCode {
  return useI18n.getState().lang;
}

export function getYtLanguageTag(): string {
  return getAppLanguageMeta(getAppLanguage()).ytLang;
}

export function useT(): (key: TranslationKey, vars?: Record<string, string | number>) => string {
  const lang = useI18n((s) => s.lang);
  return (key, vars) => translate(lang, key, vars);
}
