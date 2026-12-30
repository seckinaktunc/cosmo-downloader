import { describe, expect, it, vi } from 'vitest';
import { changeInterfaceLanguage } from '@renderer/i18n';
import { countryFlags } from '@renderer/lib/country-flags';
import { SUPPORTED_LOCALES } from '@renderer/i18n';
import enUS from '@renderer/i18n/en_US.json';
import trTR from '@renderer/i18n/tr_TR.json';
import zhCN from '@renderer/i18n/zh_CN.json';

const localeIconNames = SUPPORTED_LOCALES.map((locale) => locale.flag);

type LocaleNode = string | { [key: string]: LocaleNode };

function flattenKeys(value: LocaleNode, prefix = ''): string[] {
  if (typeof value === 'string') {
    return [prefix];
  }

  return Object.entries(value).flatMap(([key, child]) =>
    flattenKeys(child, prefix ? `${prefix}.${key}` : key)
  );
}

function flattenStrings(value: LocaleNode, prefix = ''): Map<string, string> {
  if (typeof value === 'string') {
    return new Map([[prefix, value]]);
  }

  return new Map(
    Object.entries(value).flatMap(([key, child]) =>
      Array.from(flattenStrings(child, prefix ? `${prefix}.${key}` : key))
    )
  );
}

function placeholders(value: string): string[] {
  return Array.from(value.matchAll(/{{\s*[\w.]+\s*}}/g), ([match]) => match).sort();
}

describe('i18n locale resources', () => {
  it('keeps the document language synchronized with supported languages and fallback', async () => {
    vi.stubGlobal('document', { documentElement: { lang: '' } });
    try {
      for (const [locale, expected] of [
        ['tr_TR', 'tr-TR'],
        ['zh_CN', 'zh-CN'],
        ['unknown', 'en-US']
      ]) {
        await changeInterfaceLanguage(locale);
        expect(document.documentElement.lang).toBe(expected);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps Turkish and Simplified Chinese keys aligned with English', () => {
    const englishKeys = flattenKeys(enUS).sort();

    expect(flattenKeys(trTR).sort()).toEqual(englishKeys);
    expect(flattenKeys(zhCN).sort()).toEqual(englishKeys);
  });

  it('preserves interpolation placeholders across locales', () => {
    const englishStrings = flattenStrings(enUS);

    for (const locale of [trTR, zhCN]) {
      const localeStrings = flattenStrings(locale);
      for (const [key, englishValue] of englishStrings) {
        expect(placeholders(localeStrings.get(key) ?? '')).toEqual(placeholders(englishValue));
      }
    }
  });

  it('uses bundled square flag icons for supported locales', () => {
    expect(localeIconNames).toEqual(['us', 'tr', 'cn']);

    for (const iconName of localeIconNames) {
      expect(countryFlags[iconName].body).toBeDefined();
    }
  });
});
