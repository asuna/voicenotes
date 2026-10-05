import { cookies } from 'next/headers';
import { isUiLocale, type UiLocale } from '@voicenotes/domain';
import { dictionaries, LOCALE_COOKIE, type Dictionary, type ThemePreference, THEME_COOKIE, isThemePreference } from './i18n.js';

export async function getLocale(): Promise<UiLocale> {
  const value = (await cookies()).get(LOCALE_COOKIE)?.value;
  return isUiLocale(value) ? value : 'zh';
}

export async function getDictionary(): Promise<Dictionary> {
  return dictionaries[await getLocale()];
}

export async function getThemePreference(): Promise<ThemePreference> {
  const value = (await cookies()).get(THEME_COOKIE)?.value;
  return isThemePreference(value) ? value : 'system';
}
