export type ThemePreference = 'auto' | 'dark' | 'bright';

/** index.html reads the same key before first paint. */
const STORAGE_KEY = 'logo-qr-theme';

export function parseThemePreference(value: string | null): ThemePreference {
  return value === 'dark' || value === 'bright' ? value : 'auto';
}

export function applyTheme(preference: ThemePreference, root: HTMLElement = document.documentElement) {
  if (preference === 'auto') delete root.dataset.theme;
  else root.dataset.theme = preference;
}

function readSavedTheme(): ThemePreference {
  try {
    return parseThemePreference(localStorage.getItem(STORAGE_KEY));
  } catch (error) {
    console.warn('The saved theme could not be read, so the theme follows the system.', error);
    return 'auto';
  }
}

function saveTheme(preference: ThemePreference) {
  try {
    if (preference === 'auto') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, preference);
  } catch (error) {
    console.warn('The theme choice could not be saved, so it lasts only until the page reloads.', error);
  }
}

export function initThemeSwitch(radios: Iterable<HTMLInputElement>) {
  const preference = readSavedTheme();
  applyTheme(preference);
  for (const radio of radios) {
    radio.checked = radio.value === preference;
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      const chosen = parseThemePreference(radio.value);
      applyTheme(chosen);
      saveTheme(chosen);
    });
  }
}
