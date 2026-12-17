import { useEffect, useMemo, useState } from 'react'
import type { Chain } from 'viem'
import Dialog from '../../components/Dialog'
import ui from '../../components/ui.module.css'
import { generateRandomPrivateKeys, parseKeyText, validatePrivateKey, validatePrivateKeys } from '../../lib/wallet/keys'
import { ADD_GENERATE_MAX, GENERATE_MAX, type WalletGroup, type WalletGroupInput } from '../../lib/wallet/types'
import { validateBalanceConfig, type BalanceConfig } from '../../lib/balance/config'
import { DISPERSE_CONTRACT_ADDRESS } from '../../lib/balance/contractQuery'

/*
 * Dialogs for the wallet tool. Fields, limits and validation follow the Robots modals (WalletGenerateModal,
 * WalletImportModal, AddWalletModal, EditWalletModal, BalanceConfigModal); layout and copy are redesigned.
 * Key inputs: no autocomplete/spellcheck, keys are never echoed in errors (only their position).
 */

export type CreateMode = 'generate' | 'import'

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className={ui.segmented} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

const KEY_INPUT_PROPS = { autoComplete: 'off', spellCheck: false, autoCorrect: 'off', autoCapitalize: 'off', 'data-lpignore': 'true' } as const

function invalidSummary(invalid: { index: number; error: string }[]): string {
  const shown = invalid.slice(0, 5).map((i) => `第 ${i.index + 1} 个：${i.error}`)
  return `有 ${invalid.length} 个私钥无效，未导入任何钱包。${shown.join('；')}${invalid.length > 5 ? '…' : ''}`
}

export function CreateGroupDialog({
  open,
  initialMode,
  onClose,
  onCreate,
}: {
  open: boolean
  initialMode: CreateMode
  onClose: () => void
  onCreate: (input: WalletGroupInput, mode: CreateMode) => void
}) {
  const [mode, setMode] = useState<CreateMode>(initialMode)
  const [name, setName] = useState('')
  const [tag, setTag] = useState('')
  const [count, setCount] = useState('5')
  const [keysText, setKeysText] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) {
      setMode(initialMode)
      setName('')
      setTag('')
      setCount('5')
      setKeysText('')
      setErrors({})
      setBusy(false)
    }
  }, [open, initialMode])

  const parsedCount = useMemo(() => parseKeyText(keysText).length, [keysText])

  const submit = () => {
    const next: Record<string, string> = {}
    if (!name.trim()) next.name = '请输入钱包组名称'
    if (!tag.trim()) next.tag = '请输入标签'
    let keys: string[] = []
    if (mode === 'generate') {
      const n = Number(count)
      if (!Number.isInteger(n) || n < 1 || n > GENERATE_MAX) next.count = `钱包数量必须在 1–${GENERATE_MAX} 之间`
    } else {
      keys = parseKeyText(keysText)
      if (keys.length === 0) next.keys = '请至少输入一个私钥'
      else {
        const { invalid } = validatePrivateKeys(keys)
        if (invalid.length) next.keys = invalidSummary(invalid)
      }
    }
    setErrors(next)
    if (Object.keys(next).length) return
    setBusy(true)
    // Let the busy state paint before the synchronous key work (2000 keys takes a moment).
    window.setTimeout(() => {
      try {
        const privateKeys = mode === 'generate' ? generateRandomPrivateKeys(Number(count)) : keys
        onCreate({ name: name.trim(), tag: tag.trim(), privateKeys }, mode)
      } catch (e) {
        setErrors({ form: e instanceof Error ? e.message : '操作失败' })
        setBusy(false)
      }
    }, 0)
  }

  return (
    <Dialog
      open={open}
      title="新建钱包组"
      description="随机生成新钱包，或粘贴已有私钥。私钥只保存在本浏览器。"
      onClose={onClose}
      onSubmit={submit}
      width={560}
      testId="create-dialog"
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose}>
            取消
          </button>
          <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`} disabled={busy} aria-busy={busy}>
            {busy ? '处理中…' : mode === 'generate' ? '生成钱包组' : '导入钱包组'}
          </button>
        </>
      }
    >
      <Segmented
        label="创建方式"
        value={mode}
        onChange={(m) => {
          setMode(m)
          setErrors({})
        }}
        options={[
          { value: 'generate', label: '随机生成' },
          { value: 'import', label: '导入私钥' },
        ]}
      />
      <div className={ui.row2}>
        <label className={ui.field}>
          <span className={`${ui.label} ${ui.req}`}>钱包组名称</span>
          <input className={ui.input} value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!errors.name} placeholder="例如：做市主钱包" autoFocus />
          {errors.name ? <span className={ui.error}>{errors.name}</span> : null}
        </label>
        <label className={ui.field}>
          <span className={`${ui.label} ${ui.req}`}>标签</span>
          <input className={ui.input} value={tag} onChange={(e) => setTag(e.target.value)} aria-invalid={!!errors.tag} placeholder="例如：主要交易、测试" />
          {errors.tag ? <span className={ui.error}>{errors.tag}</span> : null}
        </label>
      </div>
      {mode === 'generate' ? (
        <label className={ui.field}>
          <span className={`${ui.label} ${ui.req}`}>生成数量</span>
          <input className={ui.input} type="number" min={1} max={GENERATE_MAX} step={1} value={count} onChange={(e) => setCount(e.target.value)} aria-invalid={!!errors.count} />
          {errors.count ? <span className={ui.error}>{errors.count}</span> : <span className={ui.help}>1–{GENERATE_MAX} 个；每个钱包随机生成私钥与地址。</span>}
        </label>
      ) : (
        <label className={ui.field}>
          <span className={`${ui.label} ${ui.req}`}>私钥</span>
          <textarea
            className={ui.textarea}
            value={keysText}
            onChange={(e) => {
              setKeysText(e.target.value)
              if (errors.keys)
                setErrors((prev) => {
                  const next = { ...prev }
                  delete next.keys
                  return next
                })
            }}
            aria-invalid={!!errors.keys}
            placeholder={'每行一个私钥，也可用逗号、空格或制表符分隔\n0x…\n0x…'}
            data-testid="keys-input"
            {...KEY_INPUT_PROPS}
          />
          {errors.keys ? (
            <span className={ui.error} role="alert">
              {errors.keys}
            </span>
          ) : (
            <span className={ui.help} data-testid="keys-count">
              {parsedCount > 0 ? `已识别 ${parsedCount} 个私钥，提交时逐个校验` : '支持带或不带 0x 前缀；地址由私钥自动推导。'}
            </span>
          )}
        </label>
      )}
      {errors.form ? <div className={`${ui.notice} ${ui.noticeError}`}>{errors.form}</div> : null}
    </Dialog>
  )
}

export function AddWalletDialog({ open, group, onClose, onAdd }: { open: boolean; group: WalletGroup; onClose: () => void; onAdd: (privateKeys: string[]) => void }) {
  const [mode, setMode] = useState<'generate' | 'manual'>('generate')
  const [count, setCount] = useState('1')
  const [key, setKey] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) {
      setMode('generate')
      setCount('1')
      setKey('')
      setError('')
    }
  }, [open])

  const submit = () => {
    if (mode === 'generate') {
      const n = Number(count)
      if (!Number.isInteger(n) || n < 1 || n > ADD_GENERATE_MAX) return setError(`生成数量必须在 1–${ADD_GENERATE_MAX} 之间`)
      onAdd(generateRandomPrivateKeys(n))
    } else {
      const trimmed = key.trim()
      if (!trimmed) return setError('请输入私钥')
      const v = validatePrivateKey(trimmed)
      if (!v.isValid) return setError(v.error ?? '私钥无效')
      onAdd([trimmed])
    }
  }

  return (
    <Dialog
      open={open}
      title="添加钱包"
      description={`添加到「${group.name}」，当前 ${group.wallets.length} 个钱包。`}
      onClose={onClose}
      onSubmit={submit}
      width={480}
      testId="add-dialog"
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose}>
            取消
          </button>
          <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`}>
            添加钱包
          </button>
        </>
      }
    >
      <Segmented
        label="添加方式"
        value={mode}
        onChange={(m) => {
          setMode(m)
          setError('')
        }}
        options={[
          { value: 'generate', label: '随机生成' },
          { value: 'manual', label: '手动添加私钥' },
        ]}
      />
      {mode === 'generate' ? (
        <label className={ui.field}>
          <span className={`${ui.label} ${ui.req}`}>生成数量</span>
          <input className={ui.input} type="number" min={1} max={ADD_GENERATE_MAX} step={1} value={count} onChange={(e) => setCount(e.target.value)} aria-invalid={!!error} autoFocus />
          {error ? <span className={ui.error}>{error}</span> : <span className={ui.help}>一次 1–{ADD_GENERATE_MAX} 个。</span>}
        </label>
      ) : (
        <label className={ui.field}>
          <span className={`${ui.label} ${ui.req}`}>私钥</span>
          <textarea className={ui.textarea} style={{ minHeight: 80 }} value={key} onChange={(e) => setKey(e.target.value)} aria-invalid={!!error} placeholder="支持 0x 前缀" data-testid="add-key-input" {...KEY_INPUT_PROPS} />
          {error ? <span className={ui.error}>{error}</span> : <span className={ui.help}>新钱包与组内现有钱包一起管理。</span>}
        </label>
      )}
    </Dialog>
  )
}

export function EditGroupDialog({ open, group, onClose, onSave }: { open: boolean; group: WalletGroup; onClose: () => void; onSave: (u: { name: string; tag: string }) => void }) {
  const [name, setName] = useState(group.name)
  const [tag, setTag] = useState(group.tag)
  const [errors, setErrors] = useState<Record<string, string>>({})
  useEffect(() => {
    if (open) {
      setName(group.name)
      setTag(group.tag)
      setErrors({})
    }
  }, [open, group.name, group.tag])

  const submit = () => {
    const next: Record<string, string> = {}
    const n = name.trim()
    const t = tag.trim()
    if (!n) next.name = '请输入钱包组名称'
    else if (n.length > 50) next.name = '钱包组名称不能超过 50 个字符'
    if (!t) next.tag = '请输入标签'
    else if (t.length > 20) next.tag = '标签不能超过 20 个字符'
    setErrors(next)
    if (Object.keys(next).length === 0) onSave({ name: n, tag: t })
  }

  return (
    <Dialog
      open={open}
      title="编辑钱包组"
      description={`${group.walletCount} 个钱包 · 创建于 ${new Date(group.createdAt).toLocaleString()}`}
      onClose={onClose}
      onSubmit={submit}
      width={440}
      testId="edit-dialog"
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose}>
            取消
          </button>
          <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`}>
            保存
          </button>
        </>
      }
    >
      <label className={ui.field}>
        <span className={`${ui.label} ${ui.req}`}>钱包组名称</span>
        <input className={ui.input} value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!errors.name} autoFocus />
        {errors.name ? <span className={ui.error}>{errors.name}</span> : null}
      </label>
      <label className={ui.field}>
        <span className={`${ui.label} ${ui.req}`}>标签</span>
        <input className={ui.input} value={tag} onChange={(e) => setTag(e.target.value)} aria-invalid={!!errors.tag} />
        {errors.tag ? <span className={ui.error}>{errors.tag}</span> : null}
      </label>
    </Dialog>
  )
}

export function BalanceSettingsDialog({
  open,
  chain,
  config,
  defaultRpc,
  onClose,
  onSave,
}: {
  open: boolean
  chain: Chain
  config: BalanceConfig
  defaultRpc?: string
  onClose: () => void
  onSave: (c: BalanceConfig) => void
}) {
  const [draft, setDraft] = useState({ timeout: String(config.timeout), tokenAddress: config.tokenAddress, customRpcUrl: config.customRpcUrl ?? '', useFastMode: config.useFastMode !== false })
  const [errors, setErrors] = useState<Partial<Record<keyof BalanceConfig, string>>>({})
  useEffect(() => {
    if (open) {
      setDraft({ timeout: String(config.timeout), tokenAddress: config.tokenAddress, customRpcUrl: config.customRpcUrl ?? '', useFastMode: config.useFastMode !== false })
      setErrors({})
    }
  }, [open, config])

  const submit = () => {
    const next: BalanceConfig = { timeout: Number(draft.timeout), tokenAddress: draft.tokenAddress.trim(), customRpcUrl: draft.customRpcUrl.trim(), useFastMode: draft.useFastMode }
    const errs = validateBalanceConfig(next)
    setErrors(errs)
    if (Object.keys(errs).length === 0) onSave(next)
  }

  return (
    <Dialog
      open={open}
      title="余额查询设置"
      description={`当前网络：${chain.name}（${chain.nativeCurrency.symbol}，Chain ID ${chain.id}）。设置按钱包组保存在本浏览器。`}
      onClose={onClose}
      onSubmit={submit}
      width={520}
      testId="settings-dialog"
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose}>
            取消
          </button>
          <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`}>
            保存设置
          </button>
        </>
      }
    >
      <label className={ui.field}>
        <span className={ui.label}>Token 合约地址（可选）</span>
        <input
          className={ui.input}
          value={draft.tokenAddress}
          onChange={(e) => setDraft({ ...draft, tokenAddress: e.target.value })}
          aria-invalid={!!errors.tokenAddress}
          placeholder={`留空查询 ${chain.nativeCurrency.symbol} 余额`}
          spellCheck={false}
        />
        {errors.tokenAddress ? <span className={ui.error}>{errors.tokenAddress}</span> : <span className={ui.help}>填写后查询该 ERC20 余额（按 18 位小数换算，与原工具一致）。</span>}
      </label>
      <div className={ui.row2}>
        <label className={ui.field}>
          <span className={`${ui.label} ${ui.req}`}>超时（秒）</span>
          <input className={ui.input} type="number" min={5} max={300} value={draft.timeout} onChange={(e) => setDraft({ ...draft, timeout: e.target.value })} aria-invalid={!!errors.timeout} />
          {errors.timeout ? <span className={ui.error}>{errors.timeout}</span> : <span className={ui.help}>5–300 秒</span>}
        </label>
        <div className={ui.field}>
          <span className={ui.label}>查询方式</span>
          <label className={ui.check}>
            <input type="checkbox" checked={draft.useFastMode} onChange={(e) => setDraft({ ...draft, useFastMode: e.target.checked })} />
            急速模式（JSON-RPC 批量请求）
          </label>
          <span className={ui.help}>{draft.useFastMode ? '每批 200 个地址' : `关闭后通过合约 ${DISPERSE_CONTRACT_ADDRESS.slice(0, 8)}… 批量读取`}</span>
        </div>
      </div>
      <label className={ui.field}>
        <span className={ui.label}>自定义 RPC（可选）</span>
        <input
          className={ui.input}
          value={draft.customRpcUrl}
          onChange={(e) => setDraft({ ...draft, customRpcUrl: e.target.value })}
          aria-invalid={!!errors.customRpcUrl}
          placeholder={defaultRpc ?? 'https://'}
          spellCheck={false}
        />
        {errors.customRpcUrl ? <span className={ui.error}>{errors.customRpcUrl}</span> : <span className={ui.help}>留空使用当前网络的默认 RPC。只发送地址，不发送私钥。</span>}
      </label>
    </Dialog>
  )
}
