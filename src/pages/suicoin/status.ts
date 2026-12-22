import { downloadText } from '../../components/sui/download'
import type { CoinRecord, CoinStatus } from '../../lib/sui/coin/plan'

export const STATUS_LABEL: Record<CoinStatus, string> = {
  ready: '编译成功，待确认发布',
  publishing: '发布中',
  success: '发布成功',
  failed: '发布失败',
  unknown: '结果待核实',
}

export const isUnresolved = (r: CoinRecord | null) => r?.status === 'unknown'

/** What the coin type will look like; the package address exists only after publishing. */
export const expectedType = (moduleName: string, typeName: string) => `0x发布地址::${moduleName || '…'}::${typeName || '…'}`

export const exportCoin = (r: CoinRecord) => downloadText(`coin-${r.id}.json`, JSON.stringify(r, null, 2), 'application/json')

/** The link the disperse tool reads: coin type, precision and network. */
export const disperseLink = (r: CoinRecord) =>
  `/sui/disperse?${new URLSearchParams({ coinType: r.coinType ?? '', decimals: String(r.metadata.decimals), network: r.network })}`
