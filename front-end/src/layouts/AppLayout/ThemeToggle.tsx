import { useState } from 'react'
import Button from '@/shared/components/Button.tsx'

export default function ThemeToggle() {
  const [light, setLight] = useState(
    () => document.documentElement.dataset.theme === 'light',
  )
  const next = light ? 'dark' : 'light'
  const label = `Switch to ${next} mode`

  function toggleTheme() {
    document.documentElement.dataset.theme = next
    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    )
    if (meta)
      meta.content = getComputedStyle(document.documentElement).backgroundColor
    setLight(!light)
    try {
      localStorage.setItem('dms.theme', next)
    } catch {
      // The current page still works when the browser blocks storage.
    }
  }

  return (
    <Button
      variant="icon"
      aria-label={label}
      title={label}
      onClick={toggleTheme}
    >
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {light ? (
          <path d="M20.9 13.35A9 9 0 0 1 10.65 3.1a9 9 0 1 0 10.25 10.25Z" />
        ) : (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5" />
          </>
        )}
      </svg>
    </Button>
  )
}
