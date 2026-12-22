import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { useDesktop } from './shell/useDesktop'
import DesktopGate from './shell/DesktopGate'
import AppShell from './shell/AppShell'
import Home from './pages/Home'
import { ToastProvider } from './components/Toast'

// ethers + xlsx live only in the wallet chunk.
const WalletsPage = lazy(() => import('./pages/wallets/WalletsPage'))
// wagmi + react-query live only in the disperse chunk.
const DispersePage = lazy(() => import('./pages/disperse/DispersePage'))
// viem signing + DEX logic live only in the batch trade chunk.
const BatchTradePage = lazy(() => import('./pages/batchtrade/BatchTradePage'))
const CtSwapPage = lazy(() => import('./pages/ctswap/CtSwapPage'))
// The Sui SDK lives only in the Sui chunks.
const SuiDispersePage = lazy(() => import('./pages/suidisperse/SuiDispersePage'))
// The Move compiler is fetched only when a coin is compiled.
const SuiCoinPage = lazy(() => import('./pages/suicoin/SuiCoinPage'))

function Desktop() {
  return (
    <ToastProvider>
      <AppShell>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route
            path="/wallets"
            element={
              <Suspense fallback={<p role="status">加载中…</p>}>
                <WalletsPage />
              </Suspense>
            }
          />
          <Route
            path="/disperse"
            element={
              <Suspense fallback={<p role="status">加载中…</p>}>
                <DispersePage />
              </Suspense>
            }
          />
          <Route
            path="/batchtrade"
            element={
              <Suspense fallback={<p role="status">加载中…</p>}>
                <BatchTradePage />
              </Suspense>
            }
          />
          <Route
            path="/ctswap"
            element={
              <Suspense fallback={<p role="status">加载中…</p>}>
                <CtSwapPage />
              </Suspense>
            }
          />
          <Route
            path="/sui/disperse"
            element={
              <Suspense fallback={<p role="status">加载中…</p>}>
                <SuiDispersePage />
              </Suspense>
            }
          />
          <Route
            path="/sui/coin"
            element={
              <Suspense fallback={<p role="status">加载中…</p>}>
                <SuiCoinPage />
              </Suspense>
            }
          />
          {/* Robots paths of these tools, kept as aliases. */}
          <Route path="/tools/importWallet" element={<Navigate to="/wallets" replace />} />
          <Route path="/tools/disperse" element={<Navigate to="/disperse" replace />} />
          <Route path="/tools/batchtrade" element={<Navigate to="/batchtrade" replace />} />
          <Route path="/tools/ctswap" element={<Navigate to="/ctswap" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppShell>
    </ToastProvider>
  )
}

function Root() {
  // NV-080 D2: below 1024px nothing but the notice is mounted (no tools, no wallet data in the DOM).
  const isDesktop = useDesktop()
  return isDesktop ? <Desktop /> : <DesktopGate />
}

export default function App() {
  return (
    <BrowserRouter>
      <Root />
    </BrowserRouter>
  )
}
