import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { useDesktop } from './shell/useDesktop'
import DesktopGate from './shell/DesktopGate'
import AppShell from './shell/AppShell'
import Home from './pages/Home'

function Root() {
  const isDesktop = useDesktop()
  if (!isDesktop) return <DesktopGate />
  return (
    <AppShell title="首页">
      <Home />
    </AppShell>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Root />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
