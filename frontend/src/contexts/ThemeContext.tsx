import { useEffect, useState } from 'react'
import { useSettings } from '@/hooks/useSettings'
import { useAuth } from '@/hooks/useAuth'
import { applyColorTheme, applyFontSize, getDocumentThemeMode, type ThemeMode } from '@/lib/theme/colorTheme'
import { ThemeContext } from './theme-context'

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated } = useAuth()
  const { preferences } = useSettings('default', { enabled: isAuthenticated })
  const [themeMode, setThemeMode] = useState<ThemeMode>(getDocumentThemeMode)
  const hasPreferences = preferences !== undefined
  const theme = preferences?.theme || 'dark'
  const colorTheme = preferences?.colorTheme
  const fontSize = preferences?.fontSize

  useEffect(() => {
    if (!hasPreferences) return

    applyFontSize(document.documentElement, fontSize)
  }, [hasPreferences, fontSize])

  useEffect(() => {
    if (!hasPreferences) return

    const root = document.documentElement

    const applyTheme = (isDark: boolean) => {
      root.classList.toggle('dark', isDark)
      setThemeMode(isDark ? 'dark' : 'light')
      applyColorTheme(root, colorTheme, isDark)
    }

    if (theme === 'system') {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
      applyTheme(mediaQuery.matches)

      const listener = (event: MediaQueryListEvent) => applyTheme(event.matches)
      mediaQuery.addEventListener('change', listener)
      return () => mediaQuery.removeEventListener('change', listener)
    }

    applyTheme(theme === 'dark')
  }, [hasPreferences, theme, colorTheme])

  return <ThemeContext.Provider value={themeMode}>{children}</ThemeContext.Provider>
}
