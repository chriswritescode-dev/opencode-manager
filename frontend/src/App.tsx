
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createBrowserRouter, RouterProvider, Outlet, useNavigate, useLocation, useParams, Navigate } from 'react-router-dom'
import { useEffect, useRef, useCallback, type ReactNode, type RefObject } from 'react'
import { DEVICE_PAIRING_PATH, LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { Toaster } from 'sonner'
import { Repos } from './pages/Repos'
import { RepoDetail } from './pages/RepoDetail'
import { LinkedServerRedirect } from './pages/LinkedServerRedirect'
import { RemoteProject } from './pages/RemoteProject'
import { SessionDetail } from './pages/SessionDetail'
import { Schedules } from './pages/Schedules'
import { GlobalSchedules } from './pages/GlobalSchedules'
import { Login } from './pages/Login'
import { Pair } from './pages/Pair'
import { Register } from './pages/Register'
import { Setup } from './pages/Setup'
import { AssistantRedirect } from './pages/AssistantRedirect'
import { SettingsDialog } from './components/settings/SettingsDialog'
import { VersionNotifier } from './components/VersionNotifier'
import { PwaUpdatePrompt } from '@/components/PwaUpdatePrompt'
import { MobileTabBar } from '@/components/navigation/MobileTabBar'
import { MobileSheetHost } from '@/components/navigation/MobileSheetHost'
import { RouteErrorBoundary } from '@/components/ui/route-error-boundary'
import { NotFoundState } from '@/components/ui/not-found-state'
import { DesktopSidebar } from '@/components/navigation/DesktopSidebar'
import { useRightEdgeSwipe, useSwipeBack } from './hooks/useMobile'
import { useMobileTabBar } from '@/hooks/useMobileTabBar'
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
import { useSwipeNavigation } from '@/contexts/swipe-navigation-context'
import { SSHHostKeyDialog } from './components/ssh/SSHHostKeyDialog'
import { loginLoader, setupLoader, registerLoader, protectedLoader } from './lib/auth-loaders'
import { getSwipeBackTarget, isSessionDetailRoute } from '@/lib/navigation'
import { onNotificationClick } from '@/lib/serviceWorker'
import { applyPersistedQueryDefaults } from '@/lib/queryPersistence'
import { useAuth } from '@/hooks/useAuth'
import { useOpenCodeFailureToast } from '@/hooks/useOpenCodeFailureToast'
import { useOpenCodeServerActions } from '@/hooks/useOpenCodeServerActions'
import { useGlobalShortcutActions } from '@/hooks/useGlobalShortcutActions'
import { useSidebarServerRouteSync } from '@/hooks/useSidebarServerSelection'
import { usePushSubscriptionSessionSync } from '@/hooks/usePushSubscriptionSessionSync'
import { RestartServerDialog } from '@/components/settings/RestartServerDialog'
import { PermissionDialogWrapper } from '@/components/session/PermissionDialogWrapper'
import { DesktopWorkbench } from '@/components/workbench/DesktopWorkbench'
import { WorkbenchProvider } from '@/components/workbench/WorkbenchContext'
import { useWorkbench } from '@/components/workbench/workbench-context'
import { useDesktop } from '@/hooks/useDesktop'
import { cn } from '@/lib/utils'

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
      position="bottom-right"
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

function AppShellLayout({ rootRef }: { rootRef: RefObject<HTMLDivElement | null> }) {
  const isDesktop = useDesktop()
  const workbench = useWorkbench()
  const hideRouteArea = isDesktop && workbench?.state.dockMaximized === true

  return (
    <div className="flex h-dvh w-full min-w-0 flex-col">
      <PwaUpdatePrompt />
      <div
        ref={rootRef}
        className={cn('flex flex-1 min-h-0 w-full min-w-0', hideRouteArea && 'hidden')}
      >
        <DesktopSidebar />
        <main className="flex-1 min-w-0 min-h-0 flex flex-col">
          <Outlet />
        </main>
      </div>
      <DesktopWorkbench />
    </div>
  )
}

export function AppShell() {
  const navigate = useNavigate()
  const location = useLocation()
  const rootRef = useRef<HTMLDivElement>(null)
  const { openSheet, open } = useMobileTabBar()

  const swipeNav = useSwipeNavigation()

  const getRouteSwipeBackTarget = useCallback(
    () => swipeNav?.backTarget() ?? getSwipeBackTarget(location.pathname, location.search),
    [swipeNav, location.pathname, location.search]
  )

  const canSwipeBack = useCallback(
    () => !swipeNav?.isSuspended() && getRouteSwipeBackTarget() !== null,
    [swipeNav, getRouteSwipeBackTarget]
  )

  const handleSwipeBack = useCallback(() => {
    const target = getRouteSwipeBackTarget()
    if (target) navigate(target)
  }, [getRouteSwipeBackTarget, navigate])

  const { bind: bindRouteSwipe } = useSwipeBack(
    () => {},
    {
      enabled: true,
      suspendsRouteSwipe: false,
      canBack: canSwipeBack,
      onBack: handleSwipeBack,
    }
  )

  const canOpenMoreWithSwipe = () => {
    return isSessionDetailRoute(location.pathname) && !openSheet
  }

  const { bind: bindMoreSwipe } = useRightEdgeSwipe(
    () => open('more'),
    {
      enabled: canOpenMoreWithSwipe(),
      edgeWidth: 32,
      threshold: 60,
    }
  )

  useEffect(() => {
    const cleanup = bindRouteSwipe(rootRef.current)
    return () => {
      cleanup?.()
    }
  }, [bindRouteSwipe])

  useEffect(() => {
    const cleanup = bindMoreSwipe(rootRef.current)
    return () => {
      cleanup?.()
    }
  }, [bindMoreSwipe])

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
          <WorkbenchProvider>
            <AppShellLayout rootRef={rootRef} />
          </WorkbenchProvider>
          <MobileTabBar />
          <MobileSheetHost />
          <PermissionDialogWrapper />
          <SSHHostKeyDialogWrapper />
          <SettingsDialog />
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
