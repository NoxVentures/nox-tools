import type { BatchRecord, DisperseRecord } from '../../lib/sui/disperse/plan'

export const PLAN_LABEL: Record<DisperseRecord['status'], string> = {
  preview: '已校验，待确认',
  running: '分发中',
  success: '全部成功',
  stopped: '已停止',
}

/**
 * Batch text for reading. The stored value keeps the source's names; once a plan has stopped, a batch that never
 * reached the send step is shown as 未发送 (the source keeps showing 构建交易中 / 等待).
 */
export function batchLabel(batch: BatchRecord, plan: DisperseRecord['status']): string {
  switch (batch.status) {
    case 'success':
      return '成功'
    case 'failed':
      return '链上失败'
    case 'unknown':
      return '结果待核实'
    case 'sending':
      return '正在发送'
    case 'preparing':
      return plan === 'running' ? '构建交易中' : '未发送'
    case 'waiting':
      return plan === 'running' ? '等待间隔' : '未发送'
    default:
      return plan === 'stopped' ? '未发送' : '等待发送'
  }
}

export const isUnresolved = (r: DisperseRecord | null) => !!r?.batches.some((b) => b.status === 'unknown')
export const doneCount = (r: DisperseRecord) => r.batches.filter((b) => b.status === 'success').length

export function duration(seconds: number): string {
  if (seconds < 60) return `${seconds} 秒`
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  return [h && `${h} 小时`, m && `${m} 分`, s && `${s} 秒`].filter(Boolean).join(' ')
}

export function downloadText(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const exportRecord = (r: DisperseRecord) => downloadText(`airdrop-${r.id}.json`, JSON.stringify(r, null, 2), 'application/json')
