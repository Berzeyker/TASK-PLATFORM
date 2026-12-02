import { createContext, useContext } from 'react'
import type { Theme } from './theme'

export type ThemeContextValue = {
  theme: Theme
  toggleTheme: () => void
}

/** Default value keeps isolated components (and tests) rendering without a provider. */
export const ThemeContext = createContext<ThemeContextValue>({
  theme: 'dark',
  toggleTheme: () => {},
})

export function useTheme() {
  return useContext(ThemeContext)
}
