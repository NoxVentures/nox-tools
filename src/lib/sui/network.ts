import { InputError } from './input'

export const SUI_NETWORKS = ['testnet', 'mainnet', 'devnet'] as const
export type SuiNetwork = (typeof SUI_NETWORKS)[number]

export const NETWORK_LABEL: Record<SuiNetwork, string> = {
  testnet: 'Testnet · 测试网',
  mainnet: 'Mainnet · 主网',
  devnet: 'Devnet · 开发网',
}

export const DEFAULT_NETWORK: SuiNetwork = 'testnet'

export function isSuiNetwork(value: unknown): value is SuiNetwork {
  return (SUI_NETWORKS as readonly unknown[]).includes(value)
}

export const defaultRpc = (network: SuiNetwork) => `https://fullnode.${network}.sui.io:443`

export interface RpcConfig {
  network: SuiNetwork
  rpcUrl: string
}

export function rpcConfig(network: unknown, rpcUrl: string): RpcConfig {
  if (!isSuiNetwork(network)) throw new InputError('network', '请选择有效网络')
  let url: URL
  try {
    url = new URL(rpcUrl)
  } catch {
    throw new InputError('rpcUrl', '请输入有效 RPC URL')
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new InputError('rpcUrl', 'RPC 必须是 HTTPS URL，不能包含账号、查询参数或片段')
  }
  return { network, rpcUrl: url.href }
}

export const suiTxUrl = (network: string, digest: string) => `https://suiscan.xyz/${network}/tx/${encodeURIComponent(digest)}`
