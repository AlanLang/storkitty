'use client'

import { Moon, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'

interface ThemeSwitchProps {
  className?: string
}

export function ThemeSwitch({ className = '' }: ThemeSwitchProps) {
  const { resolvedTheme, setTheme } = useTheme()
  const isDark = resolvedTheme === 'dark'

  return (
    <button
      type="button"
      aria-label={isDark ? '切换到浅色主题' : '切换到深色主题'}
      onClick={() => setTheme(isDark ? 'light' : 'dark')}
      className={`relative flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-color-primary)] hover:opacity-80 transition-opacity overflow-hidden ${className}`}
    >
      <Sun
        className={`absolute h-5 w-5 transition-all duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${!isDark
          ? 'scale-100 translate-y-0 opacity-100'
          : 'scale-50 translate-y-5 opacity-0'
          }`}
      />
      <Moon
        className={`absolute h-5 w-5 transition-all duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${isDark
          ? 'scale-100 translate-y-0 opacity-100'
          : 'scale-50 translate-y-5 opacity-0'
          }`}
      />
    </button>
  )
}