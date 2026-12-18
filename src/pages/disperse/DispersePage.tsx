import { useState } from 'react'
import { WagmiProvider } from 'wagmi'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { wagmiConfig } from '../../lib/disperse/wagmi'
import DisperseTool from './DisperseTool'

/** wagmi + react-query are loaded only in this lazy chunk; the other pages need no browser wallet. */
export default function DispersePage() {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } }))
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={client}>
        <DisperseTool />
      </QueryClientProvider>
    </WagmiProvider>
  )
}
