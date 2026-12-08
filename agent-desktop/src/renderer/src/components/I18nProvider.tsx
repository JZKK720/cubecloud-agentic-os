import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { InternationalizationProvider } from "@astryxdesign/core/i18n";
import astryxEn from "@astryxdesign/core/locales/en.generated.js";
import astryxEsES from "@astryxdesign/core/locales/es-ES.generated.js";
import astryxJaJP from "@astryxdesign/core/locales/ja-JP.generated.js";
import astryxPtBR from "@astryxdesign/core/locales/pt-BR.generated.js";
import astryxPtPT from "@astryxdesign/core/locales/pt-PT.generated.js";
import astryxZhCN from "@astryxdesign/core/locales/zh-CN.generated.js";
import astryxZhTW from "@astryxdesign/core/locales/zh-TW.generated.js";
import {
  APP_LOCALES,
  DEFAULT_ACTIVE_LOCALE,
  setLocale as setSharedLocale,
  sharedI18n,
  type AppLocale,
} from "../../../shared/i18n";

/**
 * Astryx ships its own ICU catalogs keyed by BCP 47 tag. Our AppLocale tags
 * do not all match a shipped catalog (es -> es-ES, ja -> ja-JP; `id` has no
 * catalog at all and falls back to Astryx's built-in en). The mapping is
 * explicit so a missing locale degrades to English instead of rendering raw
 * "@astryx.*" keys.
 */
const ASTRYX_CATALOG_FOR: Partial<Record<AppLocale, string>> = {
  en: "en",
  es: "es-ES",
  ja: "ja-JP",
  "pt-BR": "pt-BR",
  "pt-PT": "pt-PT",
  "zh-CN": "zh-CN",
  "zh-TW": "zh-TW",
};

const ASTRYX_MESSAGES: Record<string, typeof astryxEn> = {
  en: astryxEn,
  "es-ES": astryxEsES,
  "ja-JP": astryxJaJP,
  "pt-BR": astryxPtBR,
  "pt-PT": astryxPtPT,
  "zh-CN": astryxZhCN,
  "zh-TW": astryxZhTW,
};

/** True only for a real locale string. The browser-shell shim degrades
 *  unseeded bridge methods to `{ success: false, degraded: true }`
 *  objects; applying one as a locale crashes i18next
 *  ("codes.forEach is not a function") and blanks the screen. */
function isAppLocale(value: unknown): value is AppLocale {
  return typeof value === "string" && (APP_LOCALES as string[]).includes(value);
}
import { I18nContext, type I18nContextValue } from "./I18nContext";

void sharedI18n.use(initReactI18next);

const STORAGE_KEY = "hermes-locale";

function readStoredLocale(): AppLocale {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw && (APP_LOCALES as string[]).includes(raw)) {
      return raw as AppLocale;
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_ACTIVE_LOCALE;
}

const initialLocale = readStoredLocale();
setSharedLocale(initialLocale);

export function I18nProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const [locale, setLocaleState] = useState<AppLocale>(initialLocale);
  const [mainLocaleLoaded, setMainLocaleLoaded] = useState(
    () => !window.hermesAPI?.getLocale,
  );
  const userSelectedLocale = useRef(false);

  const setLocale = useCallback((nextLocale: AppLocale) => {
    userSelectedLocale.current = true;
    setLocaleState(nextLocale);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const getMainLocale = window.hermesAPI?.getLocale;

    if (!getMainLocale) {
      return;
    }

    void getMainLocale()
      .then((mainLocale) => {
        if (cancelled || !isAppLocale(mainLocale) || userSelectedLocale.current)
          return;
        setLocaleState(mainLocale);
      })
      .catch(() => {
        /* ignore */
      })
      .finally(() => {
        if (!cancelled) {
          setMainLocaleLoaded(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!mainLocaleLoaded && !userSelectedLocale.current) return;

    // Keep <html lang> in sync so screen readers/selectors that key off the
    // document language (not the i18n catalog) see the active locale.
    try {
      document.documentElement.lang = locale;
    } catch {
      /* ignore — document may be unavailable in test renderers */
    }

    if (sharedI18n.language !== locale) {
      setSharedLocale(locale);
    }
    void window.hermesAPI?.setLocale?.(locale).catch(() => {
      /* ignore */
    });
    try {
      localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      /* ignore */
    }
  }, [locale, mainLocaleLoaded]);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale,
    }),
    [locale, setLocale],
  );

  const astryxLocale = ASTRYX_CATALOG_FOR[locale] ?? "en";
  return (
    <I18nContext.Provider value={value}>
      <I18nextProvider i18n={sharedI18n}>
        <InternationalizationProvider
          locale={astryxLocale}
          messages={{ [astryxLocale]: ASTRYX_MESSAGES[astryxLocale] }}
        >
          {children}
        </InternationalizationProvider>
      </I18nextProvider>
    </I18nContext.Provider>
  );
}
