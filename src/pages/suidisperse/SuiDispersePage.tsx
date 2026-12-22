import { useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import ui from '../../components/ui.module.css'
import tool from '../../components/tool.module.css'
import sui from '../../components/sui/sui.module.css'
import styles from './suidisperse.module.css'
import Dialog from '../../components/Dialog'
import AccountFields from '../../components/sui/AccountFields'
import { InputError, formText } from '../../lib/sui/input'
import { DEFAULT_NETWORK, NETWORK_LABEL, defaultRpc, isSuiNetwork } from '../../lib/sui/network'
import { resolveSigner } from '../../lib/sui/wallet'
import { MAX_CSV_BYTES, SAMPLE_CSV } from '../../lib/sui/disperse/csv'
import { MAX_BATCH_SIZE, MAX_INTERVAL_SECONDS, preparePlan, type PreparedPlan } from '../../lib/sui/disperse/plan'
import { disperseRecords, startDisperse } from '../../lib/sui/disperse/run'
import EntriesTable from './EntriesTable'
import RecordPanel from './RecordPanel'
import { downloadText } from '../../components/sui/download'
import { duration, isUnresolved } from './status'

/*
 * Sui 批量分发（NV-250）: the disperse page of CartelAI/adapt-sui-service source/sui-drop-static @ 0b2f673, migrated
 * and redesigned (CHG-29). Parsing, amounts, batches, transactions and stop rules live in lib/sui. The private key
 * exists only in the password input and in the signer of a running task.
 */

const REQUIRED = [
  ['rpcUrl', 'RPC 节点'],
  ['packageId', '合约 Package ID'],
  ['coinType', '代币 Coin Type'],
  ['decimals', '代币精度'],
  ['batchSize', '每批地址数'],
  ['batchIntervalSeconds', '批次间隔'],
] as const

/** ?coinType=&decimals=&network= — the link the coin creation tool opens (source create.js). */
function initialForm(params: URLSearchParams) {
  const coinType = params.get('coinType')
  const linkNetwork = coinType !== null ? params.get('network') : null
  const network = isSuiNetwork(linkNetwork) ? linkNetwork : DEFAULT_NETWORK
  const d = params.get('decimals') ?? ''
  const validDecimals = /^\d+$/.test(d) && Number(d) <= 18
  return {
    network,
    rpcUrl: defaultRpc(network),
    packageId: '',
    coinType: coinType ?? '0x2::sui::SUI',
    // A linked coin without a valid precision leaves the field empty: any default would change the amounts.
    decimals: coinType === null ? '9' : validDecimals ? String(Number(d)) : '',
    batchSize: '100',
    batchIntervalSeconds: '10',
  }
}

export default function SuiDispersePage() {
  const [params] = useSearchParams()
  const linked = params.get('coinType') !== null
  const [form, setForm] = useState(() => initialForm(params))
  const keyRef = useRef<HTMLInputElement>(null)
  const csvRef = useRef<HTMLTextAreaElement>(null)
  const recordRef = useRef<HTMLDivElement>(null)
  const [fileName, setFileName] = useState('')
  const [dragging, setDragging] = useState(false)
  const [address, setAddress] = useState('')
  const [plan, setPlan] = useState<PreparedPlan | null>(null)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState<{ text: string; field?: string } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [starting, setStarting] = useState(false)
  const { record, place } = useSyncExternalStore(disperseRecords.subscribe, disperseRecords.getSnapshot)

  const running = record?.status === 'running'
  const locked = running || starting
  const preview = plan?.record
  const fail = (e: unknown) => setError({ text: (e as Error).message, field: e instanceof InputError ? e.field : undefined })

  /** Any edit voids the preview: only the plan that was checked can be sent. */
  const invalidate = () => {
    if (plan) setDirty(true)
    setPlan(null)
    setError(null)
  }
  const change = (patch: Partial<typeof form>) => {
    setForm((prev) => ({ ...prev, ...patch }))
    invalidate()
  }
  const field = (name: keyof typeof form) => ({
    id: `sd-${name}`,
    className: ui.input,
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

  const setCsv = (text: string, name: string) => {
    if (csvRef.current) csvRef.current.value = text
    setFileName(name)
    invalidate()
  }
  const loadFile = async (file: File | undefined) => {
    if (!file || locked) return
    if (file.size > MAX_CSV_BYTES) {
      setError({ text: '文件超过 2 MB', field: 'csv' })
      return
    }
    try {
      setCsv(await file.text(), file.name)
    } catch {
      setError({ text: '文件读取失败，请重新选择', field: 'csv' })
    }
  }

  const check = (e: FormEvent) => {
    e.preventDefault()
    if (locked) return
    setError(null)
    setPlan(null)
    try {
      const missing = REQUIRED.find(([name]) => !form[name].trim())
      if (missing) throw new InputError(missing[0], `请填写${missing[1]}`)
      const csv = csvRef.current?.value ?? ''
      if (!csv.trim()) throw new InputError('csv', '请填写接收名单')
      const next = preparePlan({ ...form, privateKey: keyRef.current?.value ?? '', csv: formText(csv) })
      setAddress(next.record.sender)
      setPlan(next)
      setDirty(false)
    } catch (err) {
      fail(err)
    }
  }

  const send = async () => {
    if (!plan || starting) return
    setConfirming(false)
    setStarting(true)
    setError(null)
    try {
      await startDisperse(plan, keyRef.current?.value ?? '')
      if (keyRef.current) keyRef.current.value = ''
      setPlan(null)
      showRecord()
    } catch (e) {
      setError({ text: `没有开始发送：${(e as Error).message}`, field: e instanceof InputError ? e.field : undefined })
    } finally {
      setStarting(false)
    }
  }

  const showRecord = () => recordRef.current?.scrollIntoView({ block: 'start' })

  const status = running ? '分发中' : starting ? '正在核对节点网络' : preview ? '已校验，待确认' : dirty ? '配置已变更，请重新预览' : '等待预览'

  return (
    <div className={tool.page}>
      <div className={tool.pageHead}>
        <div>
          <h1 className={tool.pageTitle}>Sui 批量分发</h1>
          <p className={tool.pageSub}>导入接收名单，核对后按批次发送 SUI 或任意 Sui 代币。</p>
        </div>
      </div>
      <div className={ui.notice} data-testid="local-notice">
        <span aria-hidden="true">🔒</span>
        <span>私钥只在本页内存中用于签名，不写入浏览器存储。发给节点的只有交易内容和签名。</span>
      </div>
      {!running && isUnresolved(record) ? (
        <div className={`${ui.notice} ${ui.noticeWarn}`} data-testid="unresolved">
          <span>
            上一次分发有结果待核实的批次。核实之前不要重发这份名单。
            <button type="button" className={`${ui.btn} ${ui.btnSm} ${tool.inlineBtn}`} onClick={showRecord}>
              查看记录
            </button>
          </span>
        </div>
      ) : null}
      {linked ? (
        <div className={ui.notice} data-testid="link-notice">
          <span>
            已从链接填入代币{form.decimals === '' ? '，但链接没有给出有效精度，请自行填写' : '和精度'}。发送前请核对 Coin Type、精度和网络。
          </span>
        </div>
      ) : null}

      <form className={tool.layout} onSubmit={check} noValidate>
        <div className={tool.main}>
          <section className={tool.card} aria-labelledby="sd-step-1">
            <header className={tool.stepHead}>
              <span className={tool.stepNo}>1</span>
              <h2 id="sd-step-1" className={tool.cardTitle}>
                网络与发送账户
              </h2>
            </header>
            <fieldset className={sui.group} disabled={locked}>
              <AccountFields
                role="发送"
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

          <section className={tool.card} aria-labelledby="sd-step-2">
            <header className={tool.stepHead}>
              <span className={tool.stepNo}>2</span>
              <h2 id="sd-step-2" className={tool.cardTitle}>
                合约、代币与批次
              </h2>
            </header>
            <fieldset className={sui.group} disabled={locked}>
              <div className={ui.field}>
                <label className={`${ui.label} ${ui.req}`} htmlFor="sd-packageId">
                  合约 Package ID
                </label>
                <input {...field('packageId')} placeholder="0x… 已发布的批量分发合约" />
                <span className={ui.help}>需包含 batch_airdrop::disperse_token。每个网络的地址不同，本页不提供默认值。</span>
              </div>
              <div className={ui.field}>
                <label className={`${ui.label} ${ui.req}`} htmlFor="sd-coinType">
                  代币 Coin Type
                </label>
                <input {...field('coinType')} />
              </div>
              <div className={styles.quad}>
                <div className={ui.field}>
                  <label className={`${ui.label} ${ui.req}`} htmlFor="sd-decimals">
                    代币精度
                  </label>
                  <input {...field('decimals')} type="number" min={0} max={18} />
                  <span className={ui.help}>0–18，须与代币一致</span>
                </div>
                <div className={ui.field}>
                  <label className={`${ui.label} ${ui.req}`} htmlFor="sd-batchSize">
                    每批地址数
                  </label>
                  <input {...field('batchSize')} type="number" min={1} max={MAX_BATCH_SIZE} />
                  <span className={ui.help}>1–100</span>
                </div>
                <div className={ui.field}>
                  <label className={`${ui.label} ${ui.req}`} htmlFor="sd-batchIntervalSeconds">
                    批次间隔（秒）
                  </label>
                  <input {...field('batchIntervalSeconds')} type="number" min={1} max={MAX_INTERVAL_SECONDS} />
                  <span className={ui.help}>1–3600，上一批成功后计时</span>
                </div>
              </div>
            </fieldset>
          </section>

          <section className={tool.card} aria-labelledby="sd-step-3">
            <header className={tool.stepHead}>
              <span className={tool.stepNo}>3</span>
              <h2 id="sd-step-3" className={tool.cardTitle}>
                接收名单
              </h2>
              <span className={tool.spacer} />
              <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => downloadText('airdrop-template.csv', SAMPLE_CSV, 'text/csv')} data-testid="template">
                下载模板
              </button>
              <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={locked} onClick={() => setCsv(SAMPLE_CSV, '')} data-testid="sample">
                填入示例
              </button>
            </header>
            <fieldset className={sui.group} disabled={locked}>
              <label
                className={styles.drop}
                data-over={dragging || undefined}
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragging(!locked)
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setDragging(false)
                  void loadFile(e.dataTransfer.files[0])
                }}
                data-testid="drop"
              >
                <input
                  type="file"
                  accept=".csv,text/csv"
                  aria-label="选择 CSV 文件"
                  onChange={(e) => {
                    void loadFile(e.target.files?.[0])
                    e.target.value = ''
                  }}
                  data-testid="file"
                />
                <span className={styles.fileName}>{fileName ? `已读取 ${fileName}` : '选择或拖入 CSV 文件'}</span>
                <span className={tool.help}>表头 address,amount，最大 2 MB</span>
              </label>
              <label className={tool.srOnly} htmlFor="sd-csv">
                接收名单 CSV
              </label>
              <textarea
                id="sd-csv"
                ref={csvRef}
                className={ui.textarea}
                rows={9}
                spellCheck={false}
                autoComplete="off"
                placeholder={'address,amount\n0x完整地址,1.25'}
                aria-invalid={error?.field === 'csv'}
                onInput={() => {
                  setFileName('')
                  invalidate()
                }}
                data-testid="csv"
              />
            </fieldset>
            <p className={tool.help}>数量用代币显示单位，例如 1.25。重复地址会合并；有一行地址或数量无效，整份名单都不会通过。最多 20,000 个地址。</p>
          </section>
        </div>

        <aside className={`${tool.card} ${tool.summary}`} aria-labelledby="sd-step-4" data-testid="summary">
          <header className={tool.stepHead}>
            <span className={tool.stepNo}>4</span>
            <h2 id="sd-step-4" className={tool.cardTitle}>
              核对并发送
            </h2>
          </header>
          <div>
            <div className={tool.help}>计划分发总量</div>
            <div className={styles.total} data-testid="sum-total">
              {preview ? preview.total : '—'}
            </div>
          </div>
          <dl className={tool.sumList}>
            {(
              [
                ['接收地址', preview?.entries.length.toLocaleString(), 'sum-count'],
                ['交易批次', preview?.batches.length.toLocaleString(), 'sum-batches'],
                ['间隔合计', preview && duration((preview.batches.length - 1) * preview.config.batchIntervalSeconds), 'sum-wait'],
                ['状态', status, 'sum-status'],
              ] as const
            ).map(([label, value, id]) => (
              <div key={id}>
                <dt>{label}</dt>
                <dd data-testid={id}>{value ?? '—'}</dd>
              </div>
            ))}
          </dl>
          {error ? (
            <div className={`${ui.notice} ${ui.noticeError}`} role="alert" data-testid="error">
              <span className={sui.mono}>{error.text}</span>
            </div>
          ) : null}
          <div className={sui.actions}>
            <button type="submit" className={`${ui.btn} ${preview ? '' : ui.btnPrimary}`} disabled={locked} data-testid="preview">
              {preview ? '重新校验' : '校验并预览'}
            </button>
            <button type="button" className={`${ui.btn} ${preview ? ui.btnPrimary : ''}`} disabled={!preview || locked} onClick={() => setConfirming(true)} data-testid="execute">
              确认分发
            </button>
          </div>
          <p className={tool.help}>
            {running
              ? '分发进行中，配置已锁定。进度见下方。'
              : starting
                ? '正在向 RPC 节点核对网络，通过后才会签名和发送。'
                : '预览只检查填写内容，不查询余额。发送需要账户有足够代币和 SUI 作为 Gas。'}
          </p>
        </aside>
      </form>

      {preview ? (
        <section className={tool.card} aria-labelledby="sd-preview" data-testid="preview-card">
          <header className={tool.stepHead}>
            <h2 id="sd-preview" className={tool.cardTitle}>
              预览：合并后的接收名单
            </h2>
            <span className={tool.help}>
              共 {preview.batches.length.toLocaleString()} 批，每批最多 {preview.config.batchSize} 个地址
            </span>
          </header>
          <EntriesTable entries={preview.entries} />
        </section>
      ) : null}

      <div ref={recordRef} className={sui.record}>
        {record ? (
          <RecordPanel record={record} place={place} />
        ) : (
          <section className={tool.card} data-testid="record-empty">
            <h2 className={tool.cardTitle}>最近一次分发</h2>
            <p className={tool.muted}>还没有记录。开始发送后，这里显示每一批的状态和交易。</p>
          </section>
        )}
      </div>

      <Dialog
        open={confirming && !!preview}
        title="确认分发"
        description="链上成功的转账无法撤回，请逐项核对。"
        onClose={() => setConfirming(false)}
        width={560}
        testId="confirm"
        footer={
          <>
            <button type="button" className={ui.btn} onClick={() => setConfirming(false)} autoFocus>
              返回核对
            </button>
            <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => void send()} data-testid="send">
              确认并发送
            </button>
          </>
        }
      >
        {preview ? (
          <>
            <dl className={`${tool.sumList} ${sui.confirm}`} data-testid="confirm-facts">
              {[
                ['网络', NETWORK_LABEL[preview.config.network]],
                ['RPC 节点', preview.config.rpcUrl],
                ['发送账户', preview.sender],
                ['合约 Package ID', preview.config.packageId],
                ['代币', preview.config.coinType],
                ['代币精度', String(preview.config.decimals)],
                ['总量', preview.total],
                ['接收地址', `${preview.entries.length.toLocaleString()} 个`],
                ['批次', `${preview.batches.length} 批，每批最多 ${preview.config.batchSize} 个地址，间隔 ${preview.config.batchIntervalSeconds} 秒`],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            {isUnresolved(record) ? (
              <div className={`${ui.notice} ${ui.noticeWarn} ${sui.warn}`} data-testid="confirm-unresolved">
                上一次分发还有结果待核实的批次。开始后旧记录会被替换，请先核实并导出，避免重复发送。
              </div>
            ) : null}
          </>
        ) : null}
      </Dialog>
    </div>
  )
}
