export type Theme = 'dark' | 'light'

const STORAGE_KEY = 'task-theme'

/** Theme saved by the user in this browser. Dark is the original look, so it is the fallback. */
export function getStoredTheme(): Theme {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (stored === 'light' || stored === 'dark') return stored
  } catch {
    // Storage can be unavailable (private mode); fall through to the default.
  }
  return 'dark'
}

export function storeTheme(theme: Theme) {
  try {
    window.localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    // Ignore quota/security errors: the in-memory theme still works.
  }
}

/** Applies the theme on <html> so every CSS variable and `color-scheme` follows along. */
export function applyTheme(theme: Theme) {
  const root = document.documentElement
  root.dataset.theme = theme
  root.style.colorScheme = theme
}
