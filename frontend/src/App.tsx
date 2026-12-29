import { lazy, Suspense, type MouseEvent } from 'react'
import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom'
import { Sidebar } from './components/Sidebar'
import { Dashboard } from './pages/Dashboard'
import { Portfolio } from './pages/Portfolio'
import { Fiscal } from './pages/Fiscal'
import { ImportPage } from './pages/Import'
import { History } from './pages/History'
import { Settings } from './pages/Settings'
import { NotFound } from './pages/NotFound'

// Página de prueba de los componentes comunes (#490): solo en desarrollo; en el
// build de producción import.meta.env.DEV es false y no se incluye.
const ComponentesDev = import.meta.env.DEV
  ? lazy(() => import('./pages/dev/ComponentesDev').then(m => ({ default: m.ComponentesDev })))
  : null
import { useLivePrices } from './hooks/useLivePrices'
import { ToastProvider } from './components/Toast'
import { UpdateBanner } from './components/UpdateBanner'
import { RecalculoBanner } from './components/recalculo/RecalculoBanner'
import { TopBar } from './components/TopBar'
import { useApplyTheme } from './hooks/useTheme'
import { usePrivacyStore } from './store/privacyStore'
import { useTimezoneStore } from './store/timezoneStore'
import { useTimezoneSync } from './hooks/useTimezoneSync'
import { useTituloPagina } from './hooks/useTituloPagina'
import { useStartupPreferences } from './hooks/useStartupPreferences'

function RoutedContent() {
  // Privacidad al abrir y página de inicio (#446); necesita el router.
  const esperarInicio = useStartupPreferences()
  useTituloPagina(esperarInicio)
  const { pathname } = useLocation()
  // Modo privacidad (#254): al cambiarlo se vuelven a pintar las páginas, que
  // formatean los importes con el estado nuevo. Los componentes memoizados
  // (#740) se suscriben por su cuenta (memoPrivacidad).
  usePrivacyStore(s => s.hidden)
  // Zona horaria (#390): al cambiarla se vuelve a montar la página, que
  // formatea fechas y horas con la zona nueva sin recargar.
  const tz = useTimezoneStore(s => s.tz)
  return (
    <div key={`${pathname}|${tz}`} className="animate-page-in min-h-full">
      <Routes>
        <Route path="/"         element={<Dashboard />} />
        <Route path="/portfolio" element={<Portfolio />} />
        <Route path="/fiscal"   element={<Fiscal />} />
        <Route path="/import"   element={<ImportPage />} />
        <Route path="/history"  element={<History />} />
        <Route path="/settings" element={<Settings />} />
        {ComponentesDev && <Route path="/__componentes" element={<Suspense fallback={null}><ComponentesDev /></Suspense>} />}
        {/* Cualquier otra ruta (#487): antes dejaba el contenido en blanco. */}
        <Route path="*"         element={<NotFound />} />
      </Routes>
    </div>
  )
}

// Enlace «Saltar al contenido» (#748, WCAG 2.4.1): lleva el foco a main sin
// tocar la URL (el router no usa hash).
function saltarAlContenido(e: MouseEvent<HTMLAnchorElement>) {
  e.preventDefault()
  document.getElementById('contenido')?.focus()
}

export default function App() {
  useLivePrices()
  useApplyTheme()
  useTimezoneSync()

  // React Router v7: los future flags v7_startTransition/v7_relativeSplatPath
  // ya eran el comportamiento activado en v6; en v7 son el único
  // comportamiento y la prop future ya no existe en BrowserRouter.
  return (
    <BrowserRouter useTransitions={false}>
      <ToastProvider>
      <a href="#contenido" onClick={saltarAlContenido}
        className="sr-only focus:not-sr-only focus:fixed focus:z-50 focus:top-2 focus:left-2 focus:px-3 focus:py-1.5 focus:rounded-lg focus:bg-background-card focus:text-fg focus:text-sm focus:ring-2 focus:ring-brand">
        Saltar al contenido
      </a>
      <div className="flex h-screen overflow-hidden">
        <Sidebar />
        {/* min-w-0: el contenido nunca empuja la página a lo ancho (#499) */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden bg-background-primary">
          <UpdateBanner />
          <RecalculoBanner />
          <TopBar />
          <main id="contenido" tabIndex={-1} className="flex-1 overflow-y-auto min-w-0 focus:outline-hidden">
            <RoutedContent />
          </main>
        </div>
      </div>
      </ToastProvider>
    </BrowserRouter>
  )
}
