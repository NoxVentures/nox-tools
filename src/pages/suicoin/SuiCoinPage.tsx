import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import ui from '../../components/ui.module.css'
import tool from '../../components/tool.module.css'
import sui from '../../components/sui/sui.module.css'
import styles from './suicoin.module.css'
import Dialog from '../../components/Dialog'
import AccountFields from '../../components/sui/AccountFields'
import { InputError, formText } from '../../lib/sui/input'
import { DEFAULT_NETWORK, NETWORK_LABEL, defaultRpc } from '../../lib/sui/network'
import { resolveSigner } from '../../lib/sui/wallet'
import { compileCoin } from '../../lib/sui/coin/compile'
import { MAX_TEXT_BYTES, typeNameOf } from '../../lib/sui/coin/metadata'
import { prepareCoin, type PreparedCoin } from '../../lib/sui/coin/plan'
import { coinRecords, startPublish } from '../../lib/sui/coin/run'
import CoinPanel from './CoinPanel'
import { expectedType, isUnresolved } from './status'

/*
 * Sui 一键发币 (NV-251): the coin page of CartelAI/adapt-sui-service source/sui-drop-static @ 0b2f673, migrated and
 * redesigned (CHG-29). Checks, contract source, compiler options and the publish transaction live in lib/sui/coin.
 * The private key exists only in the password input and in the signer of a running publication.
 */

const EMPTY = {
  network: DEFAULT_NETWORK,
  rpcUrl: defaultRpc(DEFAULT_NETWORK),
  name: '',
  symbol: '',
  moduleName: 'token',
  decimals: '9',
  initialSupply: '',
  description: '',
  iconUrl: '',
  freezeMetadata: true,
}

const REQUIRED = [
  ['rpcUrl', 'RPC 节点'],
  ['name', '名称'],
  ['symbol', '符号'],
  ['moduleName', '模块名'],
  ['decimals', '精度'],
  ['initialSupply', '初始供应量'],
] as const

type TextField = 'name' | 'symbol' | 'moduleName' | 'decimals' | 'initialSupply' | 'description' | 'iconUrl'

export default function SuiCoinPage() {
  const [form, setForm] = useState(EMPTY)
  const keyRef = useRef<HTMLInputElement>(null)
  const recordRef = useRef<HTMLDivElement>(null)
  const compiling = useRef<AbortController | null>(null)
  const [address, setAddress] = useState('')
  const [plan, setPlan] = useState<PreparedCoin | null>(null)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState<{ text: string; field?: string } | null>(null)
  const [busy, setBusy] = useState<'compile' | 'start' | null>(null)
  const [confirming, setConfirming] = useState(false)
  const { record, place } = useSyncExternalStore(coinRecords.subscribe, coinRecords.getSnapshot)

  useEffect(() => () => compiling.current?.abort(), [])

  const publishing = record?.status === 'publishing'
  const locked = publishing || busy !== null
  const preview = plan?.record
  const typeName = typeNameOf(form.moduleName)
  const fail = (e: unknown, prefix = '') => setError({ text: prefix + (e as Error).message, field: e instanceof InputError ? e.field : undefined })

  /** Any edit voids the compiled contract: only what was checked can be published. */
  const invalidate = () => {
    if (plan) setDirty(true)
    setPlan(null)
    setError(null)
  }
  const change = (patch: Partial<typeof form>) => {
    setForm((prev) => ({ ...prev, ...patch }))
    invalidate()
  }
  const field = (name: TextField) => ({
    id: `sc-${name}`,
    value: form[name],
    spellCheck: false,
    autoComplete: 'off',
    'aria-invalid': error?.field === name,
    'data-testid': name,
    onChange: (e: { target: { value: string } }) => change({ [name]: e.target.value }),
  })

  const verify = () => {
    setError(null)
    try {
      setAddress(resolveSigner(keyRef.current?.value).toSuiAddress())
    } catch (e) {
      setAddress('')
      fail(e)
    }
  }

  const compile = async (e: FormEvent) => {
    e.preventDefault()
    if (locked) return
    setError(null)
    setPlan(null)
    const run = new AbortController()
    compiling.current = run
    setBusy('compile')
    try {
      const missing = REQUIRED.find(([name]) => !form[name].trim())
      if (missing) throw new InputError(missing[0], `请填写${missing[1]}`)
      const next = await prepareCoin(
        { ...form, typeName, description: formText(form.description), privateKey: keyRef.current?.value ?? '' },
        (source) => compileCoin(source, run.signal),
      )
      setAddress(next.record.sender)
      setPlan(next)
      setDirty(false)
    } catch (err) {
      if (!run.signal.aborted) fail(err)
    } finally {
      setBusy(null)
    }
  }

  const publish = async () => {
    if (!plan || locked) return
    setConfirming(false)
    setBusy('start')
    setError(null)
    try {
      await startPublish(plan, keyRef.current?.value ?? '')
      if (keyRef.current) keyRef.current.value = ''
      setPlan(null)
      showRecord()
    } catch (e) {
      fail(e, '没有开始发布：')
    } finally {
      setBusy(null)
    }
  }

  const showRecord = () => recordRef.current?.scrollIntoView({ block: 'start' })

  const status = publishing
    ? '发布中'
    : busy === 'compile'
      ? '正在编译合约'
      : busy === 'start'
        ? '正在核对节点网络'
        : preview
          ? '编译成功，待确认'
          : dirty
            ? '配置已变更，请重新编译'
            : '等待编译'
  const hint = publishing
    ? '正在发布，配置已锁定。进度见下方。'
    : busy === 'compile'
      ? '合约在浏览器内编译。首次使用要下载约 7 MB 的编译器。'
      : busy === 'start'
        ? '正在向 RPC 节点核对网络，通过后才会签名和发送。'
        : '编译不会发送交易。发布需要账户有 SUI 作为 Gas，每次发布都是一个新代币。'

  return (
    <div className={tool.page}>
      <div className={tool.pageHead}>
        <div>
          <h1 className={tool.pageTitle}>Sui 一键发币</h1>
          <p className={tool.pageSub}>填写代币信息，在浏览器内编译合约，核对后发布到 Sui。</p>
        </div>
      </div>
      <div className={ui.notice} data-testid="local-notice">
        <span aria-hidden="true">🔒</span>
        <span>私钥只在本页内存中用于签名，不写入浏览器存储。发给节点的只有交易内容和签名。</span>
      </div>
      {!publishing && isUnresolved(record) ? (
        <div className={`${ui.notice} ${ui.noticeWarn}`} data-testid="unresolved">
          <span>
            上一次发布的结果待核实。核实之前不要重复发布。
            <button type="button" className={`${ui.btn} ${ui.btnSm} ${tool.inlineBtn}`} onClick={showRecord}>
              查看记录
            </button>
          </span>
        </div>
      ) : null}

      <form className={tool.layout} onSubmit={(e) => void compile(e)} noValidate>
        <div className={tool.main}>
          <section className={tool.card} aria-labelledby="sc-step-1">
            <header className={tool.stepHead}>
              <span className={tool.stepNo}>1</span>
              <h2 id="sc-step-1" className={tool.cardTitle}>
                网络与发行账户
              </h2>
            </header>
            <fieldset className={sui.group} disabled={locked}>
              <AccountFields
                role="发行"
                network={form.network}
                rpcUrl={form.rpcUrl}
                onNetwork={(network) => change({ network, rpcUrl: defaultRpc(network) })}
                onRpcUrl={(rpcUrl) => change({ rpcUrl })}
                keyRef={keyRef}
                onKeyInput={() => {
                  setAddress('')
                  invalidate()
                }}
                address={address}
                onVerify={verify}
                invalidField={error?.field}
              />
            </fieldset>
          </section>

          <section className={tool.card} aria-labelledby="sc-step-2">
            <header className={tool.stepHead}>
              <span className={tool.stepNo}>2</span>
              <h2 id="sc-step-2" className={tool.cardTitle}>
                代币信息
              </h2>
            </header>
            <fieldset className={sui.group} disabled={locked}>
              <div className={sui.pair}>
                <div className={ui.field}>
                  <label className={`${ui.label} ${ui.req}`} htmlFor="sc-name">
                    名称
                  </label>
                  <input {...field('name')} className={ui.input} maxLength={128} placeholder="例如 My Token" />
                </div>
                <div className={ui.field}>
                  <label className={`${ui.label} ${ui.req}`} htmlFor="sc-symbol">
                    符号
                  </label>
                  <input {...field('symbol')} className={ui.input} maxLength={16} placeholder="例如 MYT" />
                </div>
                <div className={ui.field}>
                  <label className={`${ui.label} ${ui.req}`} htmlFor="sc-initialSupply">
                    初始供应量
                  </label>
                  <input {...field('initialSupply')} className={ui.input} inputMode="decimal" placeholder="例如 1000000" />
                  <span className={ui.help}>用代币显示单位。发布后仍可增发，这不是上限。</span>
                </div>
                <div className={ui.field}>
                  <label className={`${ui.label} ${ui.req}`} htmlFor="sc-decimals">
                    精度
                  </label>
                  <input {...field('decimals')} className={ui.input} type="number" min={0} max={18} />
                  <span className={ui.help}>0–18，发布后不能修改</span>
                </div>
              </div>
              <div className={ui.field}>
                <label className={`${ui.label} ${ui.req}`} htmlFor="sc-moduleName">
                  合约模块名
                </label>
                <input {...field('moduleName')} className={ui.input} maxLength={64} />
                <span className={ui.help}>小写字母开头，可用小写字母、数字和下划线。类型名自动取大写形式。</span>
              </div>
              <div className={ui.field}>
                <label className={ui.label} htmlFor="sc-description">
                  描述
                </label>
                <textarea {...field('description')} className={`${ui.textarea} ${styles.description}`} maxLength={MAX_TEXT_BYTES} placeholder="介绍你的代币（可不填）" />
              </div>
              <div className={ui.field}>
                <label className={ui.label} htmlFor="sc-iconUrl">
                  图标链接
                </label>
                <input {...field('iconUrl')} className={ui.input} maxLength={MAX_TEXT_BYTES} placeholder="https://… 或 ipfs://…（可不填）" />
                <span className={ui.help}>填写可公开访问的图片链接，本页不会上传图片。</span>
              </div>
            </fieldset>
          </section>

          <section className={tool.card} aria-labelledby="sc-step-3">
            <header className={tool.stepHead}>
              <span className={tool.stepNo}>3</span>
              <h2 id="sc-step-3" className={tool.cardTitle}>
                代币信息能否修改
              </h2>
            </header>
            <fieldset className={sui.group} disabled={locked}>
              <div className={styles.choices} role="radiogroup" aria-labelledby="sc-step-3">
                {(
                  [
                    [true, '永久冻结', '发布后，名称、符号、描述和图标都不能再改。'],
                    [false, '保留修改权', '修改权交给发行账户，以后可以更新这些信息。'],
                  ] as const
                ).map(([value, title, help]) => (
                  <label key={title} className={styles.choice}>
                    <input
                      type="radio"
                      name="sc-freeze"
                      checked={form.freezeMetadata === value}
                      onChange={() => change({ freezeMetadata: value })}
                      data-testid={value ? 'freeze' : 'keep'}
                    />
                    <span>
                      <span className={styles.choiceTitle}>{title}</span>
                      <span className={ui.help}>{help}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          </section>
        </div>

        <aside className={`${tool.card} ${tool.summary}`} aria-labelledby="sc-step-4" data-testid="summary">
          <header className={tool.stepHead}>
            <span className={tool.stepNo}>4</span>
            <h2 id="sc-step-4" className={tool.cardTitle}>
              编译并发布
            </h2>
          </header>
          <div>
            <div className={tool.help}>初始供应量</div>
            <div className={styles.supply} data-testid="sum-supply">
              {preview ? `${preview.metadata.initialSupply} ${preview.metadata.symbol}` : '—'}
            </div>
          </div>
          <div>
            <div className={tool.help}>Coin Type</div>
            <p className={`${styles.type} ${sui.mono}`} data-testid="type-preview">
              {expectedType(form.moduleName, typeName)}
            </p>
          </div>
          <dl className={tool.sumList}>
            <div>
              <dt>增发权、升级权</dt>
              <dd>归发行账户</dd>
            </div>
            <div>
              <dt>状态</dt>
              <dd role="status" data-testid="sum-status">
                {status}
              </dd>
            </div>
          </dl>
          {error ? (
            <div className={`${ui.notice} ${ui.noticeError}`} role="alert" data-testid="error">
              <span className={sui.mono}>{error.text}</span>
            </div>
          ) : null}
          <div className={sui.actions}>
            <button type="submit" className={`${ui.btn} ${preview ? '' : ui.btnPrimary}`} disabled={locked} data-testid="compile">
              {busy === 'compile' ? '编译中…' : preview ? '重新编译' : '编译并预览'}
            </button>
            <button type="button" className={`${ui.btn} ${preview ? ui.btnPrimary : ''}`} disabled={!preview || locked} onClick={() => setConfirming(true)} data-testid="publish">
              确认发布
            </button>
          </div>
          <p className={tool.help}>{hint}</p>
        </aside>
      </form>

      {preview ? <CoinPanel record={preview} title="预览：将要发布的代币" /> : null}

      <div ref={recordRef} className={sui.record}>
        {record ? (
          <CoinPanel record={record} place={place} title={publishing ? '正在发布' : '最近一次发布'} />
        ) : (
          <section className={tool.card} data-testid="record-empty">
            <h2 className={tool.cardTitle}>最近一次发布</h2>
            <p className={tool.muted}>还没有记录。开始发布后，这里显示合约地址、权限对象和交易。</p>
          </section>
        )}
      </div>

      <Dialog
        open={confirming && !!preview}
        title="确认发布代币"
        description="发布会扣除 SUI Gas，发布后无法撤回。请逐项核对。"
        onClose={() => setConfirming(false)}
        width={560}
        testId="confirm"
        footer={
          <>
            <button type="button" className={ui.btn} onClick={() => setConfirming(false)} autoFocus>
              返回核对
            </button>
            <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => void publish()} data-testid="send">
              确认并发布
            </button>
          </>
        }
      >
        {preview ? (
          <>
            <dl className={`${tool.sumList} ${sui.confirm}`} data-testid="confirm-facts">
              {[
                ['网络', NETWORK_LABEL[preview.network]],
                ['RPC 节点', preview.rpcUrl],
                ['发行账户', preview.sender],
                ['名称', `${preview.metadata.name}（${preview.metadata.symbol}）`],
                ['精度', String(preview.metadata.decimals)],
                ['初始供应量', preview.metadata.initialSupply],
                ['Coin Type', expectedType(preview.metadata.moduleName, preview.metadata.typeName)],
                ['代币信息', preview.metadata.freezeMetadata ? '永久冻结，无法修改' : '可由发行账户修改'],
                ['增发权、升级权', '归发行账户'],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            {isUnresolved(record) ? (
              <div className={`${ui.notice} ${ui.noticeWarn} ${sui.warn}`} data-testid="confirm-unresolved">
                上一次发布的结果还没有核实。开始后旧记录会被替换，请先核实并导出，避免重复发币。
              </div>
            ) : null}
          </>
        ) : null}
      </Dialog>
    </div>
  )
}
