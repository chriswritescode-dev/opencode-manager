
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createBrowserRouter, RouterProvider, Outlet, useNavigate, useParams, Navigate } from 'react-router-dom'
import { useEffect, type ReactNode } from 'react'
import { DEVICE_PAIRING_PATH, LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { Toaster } from 'sonner'
import { Repos } from './pages/Repos'
import { RepoDetail } from './pages/RepoDetail'
import { LinkedServerRedirect } from './pages/LinkedServerRedirect'
import { RemoteProject } from './pages/RemoteProject'
import { SessionDetail } from './pages/SessionDetail'
import { NewSessionDraft } from './components/session/NewSessionDraft'
import { Schedules } from './pages/Schedules'
import { GlobalSchedules } from './pages/GlobalSchedules'
import { Login } from './pages/Login'
import { Pair } from './pages/Pair'
import { Register } from './pages/Register'
import { Setup } from './pages/Setup'
import { AssistantRedirect } from './pages/AssistantRedirect'
import { SettingsDialog } from './components/settings/SettingsDialog'
import { UsageDialog } from '@/components/usage/UsageDialog'
import { VersionNotifier } from './components/VersionNotifier'
import { PwaUpdatePrompt } from '@/components/PwaUpdatePrompt'
import { MobileTabBar } from '@/components/navigation/MobileTabBar'
import { MobileDrawerShell } from '@/components/navigation/MobileDrawerShell'
import { CatchUpOverlay } from '@/components/navigation/CatchUpOverlay'
import { RouteErrorBoundary } from '@/components/ui/route-error-boundary'
import { NotFoundState } from '@/components/ui/not-found-state'
import { DesktopSidebar } from '@/components/navigation/DesktopSidebar'

import { TTSProvider } from './contexts/TTSContext'
import { ThemeProvider } from './contexts/ThemeContext'
import { useThemeMode } from './contexts/theme-context'
import { AuthProvider } from './contexts/AuthContext'
import { QueryCachePersistenceProvider } from './contexts/QueryCachePersistenceContext'
import { KeyboardShortcutsProvider } from './contexts/KeyboardShortcutsContext'
import { EventProvider } from '@/contexts/EventContext'
import { useEventContext } from '@/contexts/event-context'
import { OpenCodeServerProvider } from '@/contexts/OpenCodeServerContext'
import { RepoWorktreesProvider } from '@/contexts/RepoWorktreesContext'
import { SwipeNavigationProvider } from '@/contexts/SwipeNavigationContext'
import { SSHHostKeyDialog } from './components/ssh/SSHHostKeyDialog'
import { loginLoader, setupLoader, registerLoader, protectedLoader } from './lib/auth-loaders'
import { onNotificationClick } from '@/lib/serviceWorker'
import { applyPersistedQueryDefaults } from '@/lib/queryPersistence'
import { useAuth } from '@/hooks/useAuth'
import { useOpenCodeFailureToast } from '@/hooks/useOpenCodeFailureToast'
import { useOpenCodeServerActions } from '@/hooks/useOpenCodeServerActions'
import { useGlobalShortcutActions } from '@/hooks/useGlobalShortcutActions'
import { useSidebarServerRouteSync } from '@/hooks/useSidebarServerSelection'
import { usePushSubscriptionSessionSync } from '@/hooks/usePushSubscriptionSessionSync'
import { useMobile } from '@/hooks/useMobile'
import { RestartServerDialog } from '@/components/settings/RestartServerDialog'
import { SessionPopupDialog } from '@/components/session/SessionPopupDialog'
import { GlobalSpeechPlayerBar } from '@/components/message/TextToSpeechMiniBar'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 10,
      refetchOnWindowFocus: true,
    },
  },
})

applyPersistedQueryDefaults(queryClient)

function SSHHostKeyDialogWrapper() {
  const { sshHostKey } = useEventContext()
  return (
    <SSHHostKeyDialog
      request={sshHostKey.request}
      onRespond={async (requestId, response) => {
        await sshHostKey.respond(requestId, response === 'accept')
      }}
    />
  )
}

function ThemedToaster() {
  const themeMode = useThemeMode()
  return (
    <Toaster
      theme={themeMode ?? 'light'}
      position="top-center"
      offset={{ top: 'calc(env(safe-area-inset-top) + 1.5rem)' }}
      mobileOffset={{ top: 'var(--safe-area-top)' }}
      expand={false}
      richColors
      closeButton
      duration={2500}
    />
  )
}

function HealthMonitor() {
  const { isAuthenticated } = useAuth()
  const {
    restartServerMutation,
    confirmOpen,
    setConfirmOpen,
    activeSessionCount,
    requestRestart,
    confirmRestart,
  } = useOpenCodeServerActions()
  useOpenCodeFailureToast(isAuthenticated, requestRestart)
  return (
    <RestartServerDialog
      open={confirmOpen}
      onOpenChange={setConfirmOpen}
      activeSessionCount={activeSessionCount}
      isRestarting={restartServerMutation.isPending}
      onCancel={() => setConfirmOpen(false)}
      onConfirm={confirmRestart}
    />
  )
}

function GlobalShortcuts() {
  useGlobalShortcutActions()
  return null
}

function SidebarServerRouteSync() {
  useSidebarServerRouteSync()
  return null
}

function PushSubscriptionSessionSync() {
  usePushSubscriptionSessionSync()
  return null
}

function PhoneCatchUpOverlay() {
  const isMobile = useMobile()
  if (!isMobile) return null
  return <CatchUpOverlay />
}

export function HomeRoute() {
  const isMobile = useMobile()
  return isMobile ? <NewSessionDraft /> : <Repos />
}

function ServerScope({ children }: { children: ReactNode }) {
  const { serverId } = useParams<{ serverId: string }>()

  if (!serverId || serverId === LOCAL_OPENCODE_SERVER_ID) {
    return <Navigate to="/" replace />
  }

  return <OpenCodeServerProvider serverId={serverId}>{children}</OpenCodeServerProvider>
}

function RootLayout() {
  return (
    <AuthProvider>
      <QueryCachePersistenceProvider>
        <ThemeProvider>
          <TTSProvider>
            <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-40 h-[max(env(safe-area-inset-top),0.75rem)] md:h-[env(safe-area-inset-top)] bg-background" />
            <ThemedToaster />
            <Outlet />
          </TTSProvider>
        </ThemeProvider>
      </QueryCachePersistenceProvider>
    </AuthProvider>
  )
}

export function AppShell() {
  const navigate = useNavigate()

  useEffect(
    () =>
      onNotificationClick((url) => {
        if (window.location.pathname + window.location.search !== url) navigate(url)
      }),
    [navigate]
  )

  return (
    <EventProvider>
      <RepoWorktreesProvider>
        <KeyboardShortcutsProvider>
          <GlobalShortcuts />
          <SidebarServerRouteSync />
          <PushSubscriptionSessionSync />
          <div className="flex h-dvh w-full min-w-0 flex-col">
            <PwaUpdatePrompt />
            <div className="flex flex-1 min-h-0 w-full min-w-0">
              <DesktopSidebar />
              <MobileDrawerShell>
                <main className="flex-1 min-w-0 min-h-0 flex flex-col">
                  <Outlet />
                </main>
              </MobileDrawerShell>
            </div>
          </div>
          <MobileTabBar />
          <PhoneCatchUpOverlay />
          <SessionPopupDialog />
          <GlobalSpeechPlayerBar />
          <SSHHostKeyDialogWrapper />
          <SettingsDialog />
          <UsageDialog />
          <HealthMonitor />
          <VersionNotifier />
        </KeyboardShortcutsProvider>
      </RepoWorktreesProvider>
    </EventProvider>
  )
}

const router = createBrowserRouter([
  {
    element: <RootLayout />,
    errorElement: <RouteErrorBoundary />,
    children: [
      {
        path: '/login',
        element: <Login />,
        loader: loginLoader,
      },
      {
        path: DEVICE_PAIRING_PATH,
        element: <Pair />,
      },
      {
        path: '/register',
        element: <Register />,
        loader: registerLoader,
      },
      {
        path: '/setup',
        element: <Setup />,
        loader: setupLoader,
      },
      {
        element: <AppShell />,
        errorElement: <RouteErrorBoundary />,
        children: [
          {
            path: '/',
            element: <HomeRoute />,
            loader: protectedLoader,
          },
          {
            path: '/repos',
            element: <Repos />,
            loader: protectedLoader,
          },
          {
            path: '/assistant',
            element: <AssistantRedirect />,
            loader: protectedLoader,
          },
          {
            path: '/repos/:id',
            element: <RepoDetail />,
            loader: protectedLoader,
          },
          {
            path: '/repos/:id/assistant',
            element: <AssistantRedirect />,
            loader: protectedLoader,
          },
          {
            path: '/repos/:id/sessions/:sessionId',
            element: <SessionDetail />,
            loader: protectedLoader,
          },
          {
            path: '/repos/:id/schedules',
            element: <Schedules />,
            loader: protectedLoader,
          },
          {
            path: '/schedules',
            element: <GlobalSchedules />,
            loader: protectedLoader,
          },
          {
            path: '/servers/:serverId',
            element: <LinkedServerRedirect />,
            loader: protectedLoader,
          },
          {
            path: '/servers/:serverId/projects',
            element: (
              <ServerScope>
                <RemoteProject />
              </ServerScope>
            ),
            loader: protectedLoader,
          },
          {
            path: '/servers/:serverId/sessions/:sessionId',
            element: (
              <ServerScope>
                <SessionDetail />
              </ServerScope>
            ),
            loader: protectedLoader,
          },
          {
            path: '*',
            element: (
              <NotFoundState
                title="Page Not Found"
                message="The page you are looking for does not exist."
                backTo="/"
                backLabel="Go home"
              />
            ),
            loader: protectedLoader,
          },
        ],
      },
    ],
  },
])

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <SwipeNavigationProvider>
        <RouterProvider router={router} />
      </SwipeNavigationProvider>
    </QueryClientProvider>
  )
}

export default App
