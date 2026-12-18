import { useEffect, useMemo, useState, type ReactNode } from 'react'
import Dialog from '../../components/Dialog'
import ui from '../../components/ui.module.css'
import styles from './batchtrade.module.css'
import { fromForm, toForm, validateForm, type BatchTradeConfig, type DexMode, type SettingsForm } from '../../lib/batchtrade/settings'
import { parseWallets, type ParsedWallets } from '../../lib/batchtrade/wallets'
import type { WalletGroup } from '../../lib/wallet/types'

const KEY_INPUT_PROPS = { autoComplete: 'off', spellCheck: false, autoCorrect: 'off', autoCapitalize: 'off', 'data-lpignore': 'true' } as const

function Footer({ onClose, submit }: { onClose: () => void; submit: string }) {
  return (
    <>
      <button type="button" className={ui.btn} onClick={onClose}>
        取消
      </button>
      <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`}>
        {submit}
      </button>
    </>
  )
}

/** Choose a wallet group; its keys are read from local storage only when the import is confirmed. */
export function GroupDialog({ open, groups, onClose, onImport }: { open: boolean; groups: WalletGroup[]; onClose: () => void; onImport: (group: WalletGroup) => void }) {
  const [id, setId] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    if (open) {
      setId('')
      setError('')
    }
  }, [open])
  const group = groups.find((g) => g.id === id)
  return (
    <Dialog
      open={open}
      title="从钱包组导入"
      description="把钱包页里的一组钱包加入本次交易。已在列表中的钱包不会重复添加。"
      onClose={onClose}
      onSubmit={() => {
        if (!group) return setError('请选择要导入的钱包组')
        onImport(group)
        onClose()
      }}
      width={460}
      testId="group-dialog"
      footer={<Footer onClose={onClose} submit="导入" />}
    >
      <div className={ui.field}>
        <label className={`${ui.label} ${ui.req}`} htmlFor="trade-group">
          钱包组
        </label>
        <select
          id="trade-group"
          className={ui.select}
          value={id}
          onChange={(e) => {
            setId(e.target.value)
            setError('')
          }}
          data-testid="group-select"
        >
          <option value="">请选择钱包组</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
              {g.tag ? `（${g.tag}）` : ''} · {g.walletCount} 个钱包
            </option>
          ))}
        </select>
        {error ? (
          <p className={ui.error} role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  )
}

/** Paste private keys. The text lives only in this dialog and is dropped when it closes. */
export function KeysDialog({ open, existing, onClose, onAdd }: { open: boolean; existing: { address: string }[]; onClose: () => void; onAdd: (parsed: ParsedWallets) => void }) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    setText('')
    setError('')
  }, [open])
  return (
    <Dialog
      open={open}
      title="粘贴私钥"
      description="私钥只留在本页内存里用于签名，不保存、不上传；关闭或刷新页面后需要重新添加。"
      onClose={onClose}
      onSubmit={() => {
        const parsed = parseWallets(text, existing)
        if (parsed.added.length === 0) return setError(parsed.duplicates > 0 ? '这些钱包已经在列表中' : '没有识别到有效私钥（64 位十六进制，可带 0x）')
        onAdd(parsed)
        onClose()
      }}
      testId="keys-dialog"
      footer={<Footer onClose={onClose} submit="添加" />}
    >
      <div className={ui.field}>
        <label className={`${ui.label} ${ui.req}`} htmlFor="trade-keys">
          私钥
        </label>
        <textarea
          id="trade-keys"
          className={ui.textarea}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setError('')
          }}
          aria-invalid={!!error}
          data-testid="keys-input"
          {...KEY_INPUT_PROPS}
        />
        <span className={ui.help}>每行一个，也可用逗号或空格分隔。「地址 私钥」格式中的地址会自动忽略。</span>
        {error ? (
          <p className={ui.error} role="alert" data-testid="keys-error">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  )
}

/** Amount, slippage, gas and batching (Robots TradeConfigModal). */
export function SettingsDialog({ open, config, onClose, onSave }: { open: boolean; config: BatchTradeConfig; onClose: () => void; onSave: (patch: Partial<BatchTradeConfig>) => void }) {
  const [form, setForm] = useState<SettingsForm>(() => toForm(config))
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (open) {
      setForm(toForm(config))
      setShown(false)
    }
  }, [open, config])
  const errors = useMemo(() => (shown ? validateForm(form) : {}), [shown, form])

  const field = (key: Exclude<keyof SettingsForm, 'amountType'>, label: string, unit?: string, help?: string): ReactNode => (
    <div className={ui.field}>
      <label className={`${ui.label} ${ui.req}`} htmlFor={`set-${key}`}>
        {label}
        {unit ? `（${unit}）` : ''}
      </label>
      <input
        id={`set-${key}`}
        className={ui.input}
        inputMode="decimal"
        autoComplete="off"
        value={form[key]}
        aria-invalid={!!errors[key]}
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
        data-testid={`set-${key}`}
      />
      {errors[key] ? (
        <span className={ui.error} role="alert">
          {errors[key]}
        </span>
      ) : help ? (
        <span className={ui.help}>{help}</span>
      ) : null}
    </div>
  )

  return (
    <Dialog
      open={open}
      title="交易设置"
      onClose={onClose}
      onSubmit={() => {
        setShown(true)
        if (Object.keys(validateForm(form)).length > 0) return
        onSave(fromForm(form))
        onClose()
      }}
      testId="settings-dialog"
      footer={<Footer onClose={onClose} submit="保存" />}
    >
      <div className={ui.segmented} role="radiogroup" aria-label="数量模式">
        {(['fixed', 'range'] as const).map((t) => (
          <button key={t} type="button" role="radio" aria-checked={form.amountType === t} onClick={() => setForm((f) => ({ ...f, amountType: t }))} data-testid={`amount-${t}`}>
            {t === 'fixed' ? '固定数量' : '随机范围'}
          </button>
        ))}
      </div>
      {form.amountType === 'fixed' ? (
        field('fixedAmount', '每个钱包的数量', undefined, '买入时为付出的母币数量，卖出时为卖出的子币数量。')
      ) : (
        <div className={ui.row2}>
          {field('minAmount', '每个钱包最少')}
          {field('maxAmount', '每个钱包最多')}
        </div>
      )}
      <div className={ui.row2}>
        {field('slippage', '滑点', '%')}
        {field('gasPrice', 'Gas Price', 'Gwei')}
        {field('gasLimit', 'Gas Limit')}
        {field('batchSize', '每批钱包数', undefined, '同一批内并发发送。')}
      </div>
      {field('batchDelay', '批次间隔', '毫秒', '一批全部完成后，等待这段时间再开始下一批。')}
    </Dialog>
  )
}

const MODES: { value: DexMode; name: string; desc: string }[] = [
  { value: 'auto', name: '智能选择', desc: '开始前各查一次 V2 和 V3 的报价，整批使用输出更多的版本。V3 发送前出错时，该钱包改用 V2 再试一次。' },
  { value: 'v2', name: 'V2', desc: '只用 V2 Router。支持经 WBNB、USDT 等中间代币的多跳路径。' },
  { value: 'v3', name: 'V3', desc: '只用 PancakeSwap V3 SmartRouter。单跳交易，自动选择 0.01%、0.05%、0.25%、1% 中输出最多的费率。' },
]

// eslint-disable-next-line react-refresh/only-export-components
export const dexName = (mode: DexMode) => MODES.find((m) => m.value === mode)!.name

export function DexPicker({ value, disabled, onChange }: { value: DexMode; disabled: boolean; onChange: (m: DexMode) => void }) {
  return (
    <fieldset className={styles.modes} disabled={disabled} aria-label="DEX 版本">
      <legend className={ui.label}>DEX 版本</legend>
      {MODES.map((m) => (
        <label key={m.value} className={styles.mode} data-checked={value === m.value || undefined}>
          <input type="radio" name="dex-mode" value={m.value} checked={value === m.value} onChange={() => onChange(m.value)} data-testid={`dex-${m.value}`} />
          <span>
            <span className={styles.modeName}>{m.name}</span>
            <span className={ui.help}>{m.desc}</span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}
