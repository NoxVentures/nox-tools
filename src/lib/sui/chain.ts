import { SuiGrpcClient } from '@mysten/sui/grpc'
import { InputError } from './input'
import { NETWORK_LABEL, type RpcConfig, type SuiNetwork } from './network'

/**
 * Genesis checkpoint digests (MystenLabs/sui, crates/sui-types/src/digests.rs). They identify a network for good.
 * Devnet is reset regularly and has no fixed one.
 */
const CHAIN_ID: Partial<Record<SuiNetwork, string>> = {
  mainnet: '4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S',
  testnet: '69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD',
}

const TIMEOUT_MS = 10_000

/**
 * Rejects unless the RPC node belongs to the selected network: a transaction signed for one network is valid on
 * whichever network the node serves. Every Sui tool must await this before it stores, signs or sends anything.
 * One read-only request (GetServiceInfo). No answer or no identifier counts as a mismatch.
 * With devnet selected only the known mainnet and testnet can be told apart.
 */
export async function assertNodeNetwork({ network, rpcUrl }: RpcConfig, timeoutMs = TIMEOUT_MS): Promise<void> {
  let id: string
  try {
    const client = new SuiGrpcClient({ network, baseUrl: rpcUrl })
    id = (await client.getChainIdentifier({ signal: AbortSignal.timeout(timeoutMs) })).chainIdentifier
  } catch {
    throw new InputError('rpcUrl', '无法确认 RPC 节点属于哪个网络（节点没有响应或返回错误），请检查节点后重试')
  }
  const actual = (Object.keys(CHAIN_ID) as SuiNetwork[]).find((n) => CHAIN_ID[n] === id)
  if (CHAIN_ID[network] ? actual === network : !actual) return
  throw new InputError(
    'rpcUrl',
    actual
      ? `RPC 节点属于 ${NETWORK_LABEL[actual]}，与所选的 ${NETWORK_LABEL[network]} 不一致，请更换节点或网络`
      : `RPC 节点不属于所选的 ${NETWORK_LABEL[network]}，请更换节点或网络`,
  )
}
