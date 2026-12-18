import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { isAddress } from 'viem'
import Dialog from '../../components/Dialog'
import ui from '../../components/ui.module.css'
import tool from '../../components/tool.module.css'
import styles from './ctswap.module.css'
import { shortAddr } from '../../lib/format'
import { commonTokens, fromCtForm, toCtForm, validateCtForm, type AmountMode, type CtDexType, type CtForm, type CtSwapConfig } from '../../lib/ctswap/settings'

/** Pick a common token or enter any ERC20 address (Robots token selector; logos from an outside site are not loaded). */
export function TokenDialog({ open, side, chainId, onClose, onPick }: { open: boolean; side: 'from' | 'to'; chainId: number; onClose: () => void; onPick: (address: string) => void }) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    setText('')
    setError('')
  }, [open])
  const pick = (address: string) => {
    onPick(address)
    onClose()
  }
  return (
    <Dialog
      open={open}
      title={side === 'from' ? '选择源代币' : '选择目标代币'}
      onClose={onClose}
      onSubmit={() => {
        const address = text.trim()
        if (!isAddress(address)) return setError('无效的合约地址')
        pick(address)
      }}
      width={460}
      testId="token-dialog"
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose}>
            取消
          </button>
          <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`}>
            使用此地址
          </button>
        </>
      }
    >
      <div className={ui.field}>
        <label className={ui.label} htmlFor="ct-token-address">
          代币合约地址
        </label>
        <input
          id="ct-token-address"
          className={ui.input}
          value={text}
          placeholder="0x… 任意 ERC20 代币"
          spellCheck={false}
          autoComplete="off"
          aria-invalid={!!error}
          onChange={(e) => {
            setText(e.target.value)
            setError('')
          }}
          data-testid="token-address"
        />
        {error ? (
          <p className={ui.error} role="alert">
            {error}
          </p>
        ) : (
          <span className={ui.help}>填写后自动读取名称和精度。</span>
        )}
      </div>
      <p className={ui.label}>常用代币</p>
      <ul className={styles.tokenList}>
        {commonTokens(chainId).map((t) => (
          <li key={t.address}>
            <button type="button" className={styles.tokenItem} onClick={() => pick(t.address)} data-testid={`token-${t.symbol}`}>
              <span className={styles.tokenSymbol}>{t.symbol}</span>
              <span className={tool.help}>{t.name}</span>
              <span className={`${tool.mono} ${tool.help}`}>{shortAddr(t.address)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}

type TextKey = Exclude<keyof CtForm, 'amountMode' | 'slippageMode' | 'gasPriceMode' | 'gasLimitMode' | 'randomDelay' | 'walletExecutionOrder'>
const AMOUNT_LABEL: Partial<Record<AmountMode, string>> = { random: '随机金额', fixed: '固定金额', all: '全部余额' }
const PRESETS = [1, 3, 5]

function Segmented<T extends string>({ value, options, label, onChange, testId }: { value: T; options: [T, string][]; label: string; onChange: (v: T) => void; testId: string }) {
  return (
    <div className={ui.segmented} role="radiogroup" aria-label={label}>
      {options.map(([v, name]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)} data-testid={`${testId}-${v}`}>
          {name}
        </button>
      ))}
    </div>
  )
}

/** Amount, slippage, gas, RPC and execution settings (Robots "交易参数" + "高级设置"). Saved together after validation. */
export function CtSettingsDialog({ open, config, onClose, onSave }: { open: boolean; config: CtSwapConfig; onClose: () => void; onSave: (patch: Partial<CtSwapConfig>) => void }) {
  const [form, setForm] = useState<CtForm>(() => toCtForm(config))
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (open) {
      setForm(toCtForm(config))
      setShown(false)
    }
  }, [open, config])
  const errors = useMemo(() => (shown ? validateCtForm(form) : {}), [shown, form])
  const patch = (p: Partial<CtForm>) => setForm((f) => ({ ...f, ...p }))

  const field = (key: TextKey, label: string, options: { help?: string; optional?: boolean; onChange?: (v: string) => void } = {}): ReactNode => (
    <div className={ui.field}>
      <label className={`${ui.label} ${options.optional ? '' : ui.req}`} htmlFor={`ct-${key}`}>
        {label}
      </label>
      <input
        id={`ct-${key}`}
        className={ui.input}
        inputMode={key === 'customRpc' ? 'url' : 'decimal'}
        autoComplete="off"
        spellCheck={false}
        value={form[key]}
        aria-invalid={!!errors[key]}
        onChange={(e) => (options.onChange ?? ((v: string) => patch({ [key]: v })))(e.target.value)}
        data-testid={`ct-${key}`}
      />
      {errors[key] ? (
        <span className={ui.error} role="alert">
          {errors[key]}
        </span>
      ) : options.help ? (
        <span className={ui.help}>{options.help}</span>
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
        if (Object.keys(validateCtForm(form)).length > 0) return
        onSave(fromCtForm(form))
        onClose()
      }}
      width={560}
      testId="ct-settings"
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
      <section className={styles.group} aria-label="数量与滑点">
        <h3 className={styles.groupTitle}>数量与滑点</h3>
        <Segmented value={form.amountMode} label="金额模式" testId="ct-amount" options={[['random', AMOUNT_LABEL.random!], ['fixed', AMOUNT_LABEL.fixed!], ['all', AMOUNT_LABEL.all!]]} onChange={(amountMode) => patch({ amountMode })} />
        {form.amountMode === 'random' ? (
          <div className={ui.row2}>
            {field('randomAmountMin', '每个钱包最少')}
            {field('randomAmountMax', '每个钱包最多')}
          </div>
        ) : form.amountMode === 'fixed' ? (
          field('fixedAmount', '每个钱包的数量')
        ) : (
          <p className={ui.help}>全部余额只能用于 OKX 路由；Pancake 路由只支持随机金额和固定金额。</p>
        )}
        <div className={styles.slippage}>
          {field('slippage', '滑点（%）', { onChange: (slippage) => patch({ slippage, slippageMode: 'custom' }) })}
          <div className={styles.presets} role="group" aria-label="常用滑点">
            {PRESETS.map((p) => (
              <button key={p} type="button" className={`${ui.btn} ${ui.btnSm}`} aria-pressed={form.slippageMode === 'preset' && form.slippage === String(p)} onClick={() => patch({ slippage: String(p), slippageMode: 'preset' })} data-testid={`slippage-${p}`}>
                {p}%
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className={styles.group} aria-label="Gas 与 RPC">
        <h3 className={styles.groupTitle}>Gas 与 RPC</h3>
        <div className={ui.row2}>
          <div>
            <p className={ui.label}>Gas Price</p>
            <Segmented value={form.gasPriceMode} label="Gas Price 模式" testId="ct-gasprice" options={[['auto', '自动'], ['fixed', '固定']]} onChange={(gasPriceMode) => patch({ gasPriceMode })} />
            {form.gasPriceMode === 'fixed' ? (
              field('gasPriceFixed', '价格（Gwei）')
            ) : (
              <p className={ui.help} data-testid="gas-auto-note">
                Pancake 路由不读取实时 Gas，选「自动」时仍使用 {form.gasPriceFixed || '1'} Gwei。
              </p>
            )}
          </div>
          <div>
            <p className={ui.label}>Gas Limit</p>
            <Segmented value={form.gasLimitMode} label="Gas Limit 模式" testId="ct-gaslimit" options={[['auto', '自动'], ['fixed', '固定']]} onChange={(gasLimitMode) => patch({ gasLimitMode })} />
            {form.gasLimitMode === 'fixed' ? field('gasLimitFixed', '上限（Gas）') : <p className={ui.help}>发送前由 RPC 估算。</p>}
          </div>
        </div>
        {field('customRpc', '自定义 RPC', { optional: true, help: '只用于查询余额和代币信息；Pancake 的报价和发送使用默认 RPC。留空则全部使用默认。' })}
      </section>

      <section className={styles.group} aria-label="仅 OKX 路由使用">
        <h3 className={styles.groupTitle}>
          执行方式 <span className={ui.tag}>仅 OKX 路由使用</span>
        </h3>
        <p className={ui.help}>可以先保存，接通 OKX 后生效。Pancake 路由每个钱包只执行一次。</p>
        <div className={ui.row2}>
          {field('loopCount', '循环次数')}
          {field('threads', '每批并发钱包数')}
        </div>
        <label className={ui.check}>
          <input type="checkbox" checked={form.randomDelay} onChange={(e) => patch({ randomDelay: e.target.checked })} data-testid="ct-randomDelay" />
          批次之间随机延迟
        </label>
        {form.randomDelay ? (
          <div className={`${ui.row2} ${styles.delay}`}>
            {field('delayMin', '最短（秒）')}
            {field('delayMax', '最长（秒）')}
          </div>
        ) : null}
        <p className={ui.label}>钱包顺序</p>
        <Segmented value={form.walletExecutionOrder} label="钱包顺序" testId="ct-order" options={[['sequential', '顺序执行'], ['random', '随机执行']]} onChange={(walletExecutionOrder) => patch({ walletExecutionOrder })} />
      </section>
    </Dialog>
  )
}

const ROUTES: { value: CtDexType; name: string; desc: string }[] = [
  { value: 'okx', name: 'OKX 聚合器', desc: '尚未接通，暂时不能开始交易。' },
  { value: 'pancake_auto', name: 'Pancake 自动', desc: '比较 V2 与 V3 报价，整批使用输出更多的版本。' },
  { value: 'pancake_v2', name: 'Pancake V2', desc: '只用 V2，支持经中间代币的多跳路径。' },
  { value: 'pancake_v3', name: 'Pancake V3', desc: '只用 V3 单跳，自动选择输出最多的费率。' },
]

// eslint-disable-next-line react-refresh/only-export-components
export const routeName = (t: CtDexType) => ROUTES.find((r) => r.value === t)?.name ?? t

export function RoutePicker({ value, disabled, onChange }: { value: CtDexType; disabled: boolean; onChange: (t: CtDexType) => void }) {
  return (
    <fieldset className={styles.routes} disabled={disabled} aria-label="DEX 路由">
      <legend className={ui.label}>DEX 路由</legend>
      {ROUTES.map((r) => (
        <label key={r.value} className={styles.route} data-checked={value === r.value || undefined}>
          <input type="radio" name="ct-route" value={r.value} checked={value === r.value} onChange={() => onChange(r.value)} data-testid={`route-${r.value}`} />
          <span>
            <span className={styles.routeName}>
              {r.name}
              {r.value === 'okx' ? <span className={ui.tag}>OKX 未接通</span> : null}
            </span>
            <span className={ui.help}>{r.desc}</span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}
