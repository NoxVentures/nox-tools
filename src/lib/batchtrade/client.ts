import { createPublicClient, http, type PublicClient, type Transport } from 'viem'
import { chainById, defaultRpcUrl } from '../chains'

/** One read client per network, with Multicall3 batching like Robots' wagmi client. RPC source: lib/chains (NV-205). */
const clients = new Map<number, PublicClient>()

export function tradeTransport(chainId: number): Transport {
  return http(defaultRpcUrl(chainById(chainId)))
}

/** Read client for a user-supplied RPC (CT Swap); without one, the shared client of the network. */
export function readClient(chainId: number, rpcUrl?: string): PublicClient {
  return rpcUrl ? (createPublicClient({ chain: chainById(chainId), transport: http(rpcUrl), batch: { multicall: true } }) as PublicClient) : tradeClient(chainId)
}

export function tradeClient(chainId: number): PublicClient {
  let client = clients.get(chainId)
  if (!client) {
    client = createPublicClient({ chain: chainById(chainId), transport: tradeTransport(chainId), batch: { multicall: true } }) as PublicClient
    clients.set(chainId, client)
  }
  return client
}
