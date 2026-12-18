import { env } from '@/config/env.ts'
import { useState, type FormEvent, type Ref } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import Button from '@/shared/components/Button.tsx'
import ThemeToggle from './ThemeToggle.tsx'
import { PanelIcon, SearchIcon } from '@/shared/components/Icons.tsx'
import type { User } from '@/shared/types/domain.ts'
import type { DemoAuthMode } from '@/features/auth/components/SignupDemoForm.tsx'

export interface HeaderProps {
  toggleRef?: Ref<HTMLButtonElement>
  sidebarOpen: boolean
  onToggleSidebar: () => void
  onAuth: (mode: DemoAuthMode) => void
  user: User | null
  onLogout: () => void
}

export default function Header({
  toggleRef,
  sidebarOpen,
  onToggleSidebar,
  onAuth,
  user,
  onLogout,
}: HeaderProps) {
  function handleSignUp() {
    onAuth('signup')
  }

  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const showNav = Boolean(user && !user.mustChangePassword)
  const keyword = pathname === '/search' ? (params.get('keyword') ?? '') : ''
  const [input, setInput] = useState(keyword)
  const [prevKeyword, setPrevKeyword] = useState(keyword)
  if (keyword !== prevKeyword) {
    setPrevKeyword(keyword)
    setInput(keyword)
  }

  function handleSearch(event: FormEvent) {
    event.preventDefault()
    const value = input.trim()
    if (value)
      void navigate(`/search?${new URLSearchParams({ keyword: value })}`)
  }

  return (
    <header className="@container flex min-h-18 shrink-0 flex-wrap items-center justify-between gap-3 px-3 py-3 sm:px-5">
      {showNav && (
        <>
          {!sidebarOpen && (
            <Button
              ref={toggleRef}
              variant="icon"
              className="desktop-toggle"
              aria-label="Open sidebar"
              aria-controls="desktop-sidebar"
              aria-expanded={sidebarOpen}
              onClick={onToggleSidebar}
            >
              <PanelIcon />
            </Button>
          )}
          <Button
            variant="icon"
            className="mobile-toggle"
            aria-label="Open sidebar"
            aria-haspopup="dialog"
            aria-controls="sidebar-dialog"
            onClick={onToggleSidebar}
          >
            <PanelIcon />
          </Button>
        </>
      )}
      {showNav && (
        <form
          role="search"
          aria-label="Document search"
          onSubmit={handleSearch}
          className="flex min-w-0 flex-1 flex-wrap items-center gap-2 @max-xl:order-last @max-xl:basis-full"
        >
          <div className="relative min-w-40 max-w-md flex-1">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-hint">
              <SearchIcon />
            </span>
            <input
              type="search"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="Search documents"
              aria-label="Search documents"
              className="w-full !min-h-[38px] !rounded-full !pl-10 !pr-4 !py-1.5 !bg-field !border-stroke !text-sm placeholder:!text-hint"
            />
          </div>
          <Button type="submit" className="!rounded-full">
            Search
          </Button>
          <Link to="/search" className="px-2 text-sm hover:underline">
            Advanced search
          </Link>
        </form>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        <ThemeToggle />
        {user ? (
          <>
            <Button variant="secondary" onClick={onLogout}>
              Log out
            </Button>
          </>
        ) : (
          env.mockEnabled && (
            <Button variant="secondary" onClick={handleSignUp}>
              Sign up
            </Button>
          )
        )}
      </div>
    </header>
  )
}
