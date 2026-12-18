import { env } from '@/config/env.ts'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import Header from '@/layouts/AppLayout/Header.tsx'
import Sidebar from '@/layouts/AppLayout/Sidebar.tsx'
import SignupDemoModal from '@/features/auth/components/SignupDemoModal.tsx'
import type { DemoAuthMode } from '@/features/auth/components/SignupDemoForm.tsx'
import { Outlet, useNavigate } from 'react-router'
import { useAuth } from '@/features/auth/context/useAuth.ts'
import { AiAssistantWidget } from '@/features/chat/components/AiAssistantWidget.tsx'

export default function AppLayout() {
  const navigate = useNavigate()
  const auth = useAuth()
  const showNav = Boolean(auth.user && !auth.user.mustChangePassword)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [authMode, setAuthMode] = useState<DemoAuthMode>('login')
  const [authOpen, setAuthOpen] = useState(false)
  const openSidebarRef = useRef<HTMLButtonElement>(null)
  const closeSidebarRef = useRef<HTMLButtonElement>(null)
  const restoreSidebarFocus = useRef(false)

  useEffect(() => {
    if (!restoreSidebarFocus.current) return
    restoreSidebarFocus.current = false
    const target = sidebarOpen ? closeSidebarRef : openSidebarRef
    target.current?.focus()
  }, [sidebarOpen])

  const mobileSidebarRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const media = window.matchMedia('(min-width: 768px)')
    function closeMobileSidebar(event: MediaQueryListEvent) {
      if (event.matches && mobileSidebarRef.current?.open)
        mobileSidebarRef.current.close()
    }
    media.addEventListener('change', closeMobileSidebar)
    return () => media.removeEventListener('change', closeMobileSidebar)
  }, [])

  function toggleSidebar() {
    if (window.matchMedia('(max-width: 767px)').matches)
      mobileSidebarRef.current?.showModal()
    else {
      restoreSidebarFocus.current = true
      setSidebarOpen((open) => !open)
    }
  }

  function openAuth(mode: DemoAuthMode) {
    if (mode === 'login') {
      navigate('/login')
      return
    }
    setAuthMode(mode)
    setAuthOpen(true)
  }

  function closeAuth() {
    setAuthOpen(false)
  }

  function switchAuthMode(mode: DemoAuthMode) {
    if (mode === 'login') {
      closeAuth()
      navigate('/login')
    } else {
      setAuthMode(mode)
    }
  }

  function closeMobileSidebar() {
    mobileSidebarRef.current?.close()
  }

  function handleSidebarBackdropClick(event: MouseEvent<HTMLDialogElement>) {
    if (event.target === event.currentTarget) closeMobileSidebar()
  }

  function handleLogout() {
    void auth.logout().then(() => {
      void navigate('/login', { replace: true })
    })
  }

  return (
    <>
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <div
        className="app-shell min-h-dvh"
        data-sidebar-open={sidebarOpen}
        data-authenticated={showNav}
      >
        {showNav && (
          <Sidebar
            closeRef={closeSidebarRef}
            collapsed={!sidebarOpen}
            onClose={toggleSidebar}
          />
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <Header
            toggleRef={openSidebarRef}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={toggleSidebar}
            onAuth={openAuth}
            user={auth.user}
            onLogout={handleLogout}
          />
          <main
            id="main-content"
            className={`min-h-0 flex-1 ${showNav ? 'pb-20' : ''}`}
            aria-label="Main content"
            tabIndex={-1}
          >
            <Outlet />
          </main>
        </div>
      </div>
      {showNav && (
        <dialog
          id="sidebar-dialog"
          ref={mobileSidebarRef}
          className="sidebar-dialog"
          aria-label="Sidebar menu"
          onClick={handleSidebarBackdropClick}
        >
          <Sidebar mobile onClose={closeMobileSidebar} />
        </dialog>
      )}
      {showNav && <AiAssistantWidget />}
      {env.mockEnabled && (
        <SignupDemoModal
          open={authOpen}
          mode={authMode}
          onClose={closeAuth}
          onSwitch={switchAuthMode}
        />
      )}
    </>
  )
}
