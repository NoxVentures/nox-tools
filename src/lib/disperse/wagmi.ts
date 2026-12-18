import { createConfig, http } from 'wagmi'
import { injected } from 'wagmi/connectors'
import type { Chain } from 'viem'
import { CHAINS, defaultRpcUrl } from '../chains'

/*
 * Browser-wallet connection for the disperse tool (Robots src/wagmi.ts). Same five networks. Differences:
 * - Reads (balances, token data, receipts) use the RPCs from lib/chains (viem public defaults or
 *   VITE_NOX_RPC_URLS); Robots' built-in provider URLs carry an API key and are not copied (see NV-205).
 * - Only the injected connector: it covers MetaMask and other extension wallets without loading the MetaMask
 *   SDK (Robots kept it with analytics off, NV-213).
 * Signing always happens in the user's wallet; this page never holds a private key.
 */
const chains = CHAINS as [Chain, ...Chain[]]

export const wagmiConfig = createConfig({
  chains,
  connectors: [injected()],
  transports: Object.fromEntries(chains.map((c) => [c.id, http(defaultRpcUrl(c))])),
})
