import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { formatUnits, type Address } from 'viem'
import ui from '../../components/ui.module.css'
import tool from '../../components/tool.module.css'
import styles from './batchtrade.module.css'
import Dialog, { ConfirmDialog } from '../../components/Dialog'
import { useToast } from '../../components/Toast'
import { DEFAULT_CHAIN_ID, chainById, loadChainId, saveChainId } from '../../lib/chains'
import { STALE_MS, chainName } from '../../lib/format'
import { loadWalletGroups } from '../../lib/wallet/storage'
import { TRADE_CHAIN_IDS, isTradeChain } from '../../lib/batchtrade/contracts'
import { configProblem, isRange, type Side } from '../../lib/batchtrade/settings'
import { parseWallets, type ParsedWallets, type TradeWallet } from '../../lib/batchtrade/wallets'
import { DexPicker, GroupDialog, KeysDialog, SettingsDialog, dexName } from './dialogs'
import ResultsTable, { readable, type RunMeta } from './ResultsTable'
import { useBatchTrade, useNow, useTokenInfo, useTradeBalances, useTradeConfig, type TokenState } from './hooks'

/*
 * 批量交易（NV-207）: Robots /tools/batchtrade migrated and redesigned (CHG-29). Same functions: token pair,
 * receive token, V2 / V3 / auto, trade settings, wallets from a group or pasted keys, balances, batch buy / sell
 * with approval, stop, results. Trading logic is in lib/batchtrade (parity with Robots checked by
 * e2e/parity-batchtrade.mjs). Keys stay in memory and only sign locally.
 */

const SIDE_LABEL: Record<Side, string> = { buy: '买入', sell: '卖出' }
/** Robots uses the default slippage of 50%; from here the confirmation points it out. */
const HIGH_SLIPPAGE = 20

function TokenInfoLine({ info, retry, invalid, testId }: { info: TokenState; retry: () => void; invalid: boolean; testId: string }) {
  let content: ReactNode = '填写合约地址后自动读取名称和精度。'
  if (invalid) content = <span className={ui.error}>合约地址格式无效</span>
  else if (info.state === 'loading') content = <span role="status">正在读取代币信息…</span>
  else if (info.state === 'error')
    content = (
      <>
        <span className={ui.error} role="alert">
          读取失败：{info.reason}
        </span>
        <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={retry}>
          重试
        </button>
      </>
    )
  else if (info.state === 'ready')
    content = (
      <>
        <span className={`${ui.tag} ${ui.tagAccent}`}>{info.symbol || '无符号'}</span>精度 {info.decimals}
      </>
    )
  return (
    <div className={styles.info} data-testid={testId}>
      {content}
    </div>
  )
}

function Choice<T extends string>({ value, options, label, disabled, onChange, testId }: { value: T; options: { value: T; label: string }[]; label: string; disabled: boolean; onChange: (v: T) => void; testId: string }) {
  return (
    <div className={ui.segmented} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} disabled={disabled} onClick={() => onChange(o.value)} data-testid={`${testId}-${o.value}`}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export default function BatchTradePage() {
  const toast = useToast()
  const { config, update } = useTradeConfig()
  const [chainId, setChainId] = useState(() => {
    const saved = loadChainId()
    return isTradeChain(saved) ? saved : DEFAULT_CHAIN_ID
  })
  const native = chainById(chainId).nativeCurrency.symbol

  const [wallets, setWallets] = useState<TradeWallet[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [groups, setGroups] = useState(() => loadWalletGroups().groups.length)
  const [dialog, setDialog] = useState<'group' | 'keys' | 'settings' | 'clear' | Side | null>(null)
  const [meta, setMeta] = useState<Map<string, RunMeta>>(new Map())
  const close = () => setDialog(null)

  const customBase = config.baseTokenType === 'custom'
  const customReceive = config.sellReceiveTokenType === 'custom'
  const token = useTokenInfo(chainId, config.traderToken)
  const base = useTokenInfo(chainId, customBase ? config.baseToken : undefined)
  const receive = useTokenInfo(chainId, customReceive ? config.sellReceiveToken : undefined)

  const pairKey = `${chainId}:${config.traderToken}:${config.baseTokenType}:${config.baseToken}`
  const bal = useTradeBalances(pairKey)
  const trade = useBatchTrade(pairKey)
  const busy = trade.run !== null
  const now = useNow(bal.at > 0)
  const stale = bal.at > 0 && now - bal.at > STALE_MS

  // Symbols are free text from the contract: long ones are cut here, the full text is next to the address input.
  const symbolOf = (i: TokenState, fallback: string) => (i.state !== 'ready' || !i.symbol ? fallback : i.symbol.length > 12 ? `${i.symbol.slice(0, 11)}…` : i.symbol)
  const tokenSymbol = symbolOf(token.info, '子币')
  const baseSymbol = customBase ? symbolOf(base.info, '母币') : native
  const receiveSymbol = customReceive ? symbolOf(receive.info, '接收代币') : baseSymbol
  const tokenDecimals = token.info.state === 'ready' ? token.info.decimals : undefined
  const baseDecimals = customBase ? (base.info.state === 'ready' ? base.info.decimals : undefined) : 18
  const receiveDecimals = customReceive ? (receive.info.state === 'ready' ? receive.info.decimals : undefined) : baseDecimals

  const chosen = useMemo(() => wallets.filter((w) => selected.has(w.address)), [wallets, selected])

  // Trading holds keys in memory only: warn before the page is closed (Robots warned too) and while a batch runs.
  const guard = busy || wallets.length > 0
  useEffect(() => {
    if (!guard) return undefined
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [guard])

  const addWallets = (parsed: ParsedWallets) => {
    setWallets((prev) => [...prev, ...parsed.added])
    setSelected((prev) => new Set([...prev, ...parsed.added.map((w) => w.address)]))
    if (parsed.added.length === 0) toast('warning', '这组钱包已经都在列表中')
    else toast('success', `已添加 ${parsed.added.length} 个钱包${parsed.duplicates ? `，跳过重复 ${parsed.duplicates} 个` : ''}`)
  }

  const problem = (side: Side): string | undefined => {
    const c = configProblem(config, side)
    if (c) return c
    if (token.info.state === 'loading') return '正在读取子币信息'
    if (token.info.state !== 'ready' || !token.info.symbol) return '子币信息读取失败，请检查地址或网络'
    const other = side === 'sell' && customReceive ? { used: true, info: receive.info, name: '接收代币' } : { used: customBase, info: base.info, name: '母币' }
    if (other.used && other.info.state === 'loading') return `正在读取${other.name}信息`
    if (other.used && other.info.state !== 'ready') return `${other.name}信息读取失败，请检查地址或网络`
    if (wallets.length === 0) return '请先添加钱包'
    if (chosen.length === 0) return '请至少选择一个钱包'
    return undefined
  }
  const buyProblem = problem('buy')
  const sellProblem = problem('sell')

  const amountText = isRange(config.amountOrRange) ? `${config.amountOrRange.min} – ${config.amountOrRange.max}（随机）` : String(config.amountOrRange)
  const highSlippage = parseFloat(config.tradeConfig.slippage) >= HIGH_SLIPPAGE
  // Robots converts the sold amount with the decimals of the RECEIVED token. Kept (NV-207 boundary), but said clearly.
  const decimalsDiffer = tokenDecimals !== undefined && receiveDecimals !== undefined && tokenDecimals !== receiveDecimals
  const soldPerUnit = decimalsDiffer ? formatUnits(10n ** BigInt(receiveDecimals), tokenDecimals) : '1'
  const wrappedOut = config.dexMode !== 'v2' && !customReceive && !customBase

  const start = async (side: Side) => {
    close()
    const sellOut = side === 'sell'
    const started = Date.now()
    const m: RunMeta = sellOut
      ? { input: tokenSymbol, output: receiveSymbol, outDecimals: receiveDecimals ?? 18 }
      : { input: baseSymbol, output: tokenSymbol, outDecimals: tokenDecimals ?? 18 }
    try {
      const result = await trade.execute(chainId, chosen, side, config, (id) => setMeta((prev) => new Map(prev).set(id, m)))
      if (!result) return
      const ok = result.rows.filter((r) => r.status === 'success').length
      const bad = result.rows.filter((r) => r.status === 'failed').length
      const open = result.rows.length - ok - bad
      const skipped = chosen.length - result.started
      toast(
        bad || open ? 'warning' : 'success',
        `批量${SIDE_LABEL[side]}结束：成功 ${ok}，失败 ${bad}${open ? `，待确认 ${open}` : ''}${skipped ? `，已停止，未执行 ${skipped}` : ''}（${Math.round((Date.now() - started) / 1000)} 秒）`,
      )
    } catch (e) {
      const text = e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message).split('\n')[0] : '未知错误'
      toast('error', `批量${SIDE_LABEL[side]}未能开始：${text}`)
    }
  }

  const queryBalances = async () => {
    const failed = await bal.query(chainId, wallets, config.traderToken as Address, customBase ? (config.baseToken as Address) : undefined, Number(config.batchSize), Number(config.batchDelay))
    if (failed === undefined) return
    if (failed > 0) toast('warning', `余额查询完成，${failed} 个钱包有查询失败项`)
    else toast('success', `余额查询完成，共 ${wallets.length} 个钱包`)
  }
  const canQuery = !busy && !bal.querying && wallets.length > 0 && tokenDecimals !== undefined && baseDecimals !== undefined && configProblem(config, 'buy') === undefined

  const cell = (value: bigint | null | undefined, decimals: number | undefined) => {
    if (value === undefined) return <span className={tool.muted}>未查询</span>
    if (value === null) return <span className={tool.bad}>查询失败</span>
    const d = decimals ?? 18
    return <span title={formatUnits(value, d)}>{readable(value, d)}</span>
  }

  const runRows = trade.run ? trade.rows.filter((r) => r.id.startsWith(`${trade.run!.id}:`)) : []
  const finished = runRows.filter((r) => r.status !== 'running').length

  const confirmSide = dialog === 'buy' || dialog === 'sell' ? dialog : null

  return (
    <div className={`${tool.page} ${styles.page}`} data-testid="batchtrade">
      <div className={tool.pageHead}>
        <div>
          <h1 className={tool.pageTitle}>批量交易</h1>
          <p className={tool.pageSub}>用一组钱包在 PancakeSwap（以太坊 V2 为 Uniswap）批量买入或卖出同一个代币。</p>
        </div>
        <div className={tool.pageActions}>
          <label className={tool.srOnly} htmlFor="trade-network">
            网络
          </label>
          <select
            id="trade-network"
            className={`${ui.select} ${tool.netSelect}`}
            value={chainId}
            disabled={busy}
            onChange={(e) => {
              const id = Number(e.target.value)
              setChainId(id)
              saveChainId(id)
            }}
            data-testid="network-select"
          >
            {TRADE_CHAIN_IDS.map((id) => (
              <option key={id} value={id}>
                {chainName(id)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className={ui.notice} data-testid="local-notice">
        <span aria-hidden="true">🔒</span>
        <span>私钥只在本浏览器内签名，不上传。确认后会直接用这些钱包发送交易，不再逐笔弹出钱包确认。</span>
      </div>

      <div className={tool.layout}>
        <div className={tool.main}>
          <section className={tool.card} aria-labelledby="step-pair">
            <header className={tool.stepHead}>
              <span className={tool.stepNo}>1</span>
              <h2 id="step-pair" className={tool.cardTitle}>
                交易对与 DEX
              </h2>
            </header>
            <div className={styles.pair}>
              <div className={styles.wide}>
                <label className={`${ui.label} ${ui.req}`} htmlFor="trader-token">
                  子币（买入得到 / 卖出付出）
                </label>
                <input id="trader-token" className={ui.input} value={config.traderToken} disabled={busy} placeholder="0x… 代币合约地址" spellCheck={false} autoComplete="off" onChange={(e) => update({ traderToken: e.target.value.trim() })} data-testid="trader-token" />
                <TokenInfoLine info={token.info} retry={token.retry} invalid={!!config.traderToken && token.info.state === 'idle'} testId="trader-info" />
              </div>
              <fieldset>
                <legend className={ui.label}>母币（买入付出）</legend>
                <Choice
                  value={config.baseTokenType}
                  label="母币类型"
                  testId="base"
                  disabled={busy}
                  options={[
                    { value: 'native', label: `原生代币 ${native}` },
                    { value: 'custom', label: '自定义代币' },
                  ]}
                  onChange={(v) => update(v === 'native' ? { baseTokenType: v, baseToken: '' } : { baseTokenType: v })}
                />
                {customBase ? (
                  <>
                    <input className={ui.input} aria-label="母币合约地址" value={config.baseToken} disabled={busy} placeholder="0x… 母币合约地址（如 USDT）" spellCheck={false} autoComplete="off" onChange={(e) => update({ baseToken: e.target.value.trim() })} data-testid="base-token" />
                    <TokenInfoLine info={base.info} retry={base.retry} invalid={!!config.baseToken && base.info.state === 'idle'} testId="base-info" />
                  </>
                ) : null}
              </fieldset>
              <fieldset>
                <legend className={ui.label}>卖出时接收</legend>
                <Choice
                  value={config.sellReceiveTokenType}
                  label="卖出接收代币"
                  testId="receive"
                  disabled={busy}
                  options={[
                    { value: 'base', label: `母币 ${baseSymbol}` },
                    { value: 'custom', label: '其他代币' },
                  ]}
                  onChange={(v) => update(v === 'base' ? { sellReceiveTokenType: v, sellReceiveToken: '' } : { sellReceiveTokenType: v })}
                />
                {customReceive ? (
                  <>
                    <input className={ui.input} aria-label="卖出接收代币合约地址" value={config.sellReceiveToken} disabled={busy} placeholder="0x… 接收代币合约地址（如 USDT）" spellCheck={false} autoComplete="off" onChange={(e) => update({ sellReceiveToken: e.target.value.trim() })} data-testid="receive-token" />
                    <TokenInfoLine info={receive.info} retry={receive.retry} invalid={!!config.sellReceiveToken && receive.info.state === 'idle'} testId="receive-info" />
                  </>
                ) : null}
              </fieldset>
            </div>
            <DexPicker value={config.dexMode} disabled={busy} onChange={(dexMode) => update({ dexMode })} />
          </section>

          <section className={tool.card} aria-labelledby="step-wallets">
            <header className={`${tool.stepHead} ${styles.walletHead}`}>
              <span className={tool.stepNo}>2</span>
              <h2 id="step-wallets" className={tool.cardTitle}>
                交易钱包
              </h2>
              <span className={tool.help} data-testid="wallet-count">
                共 {wallets.length} 个，已选 {chosen.length} 个
              </span>
              <span className={tool.spacer} />
              <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={busy || groups === 0} title={groups === 0 ? '钱包页还没有钱包组' : undefined} onClick={() => setDialog('group')} data-testid="open-group">
                从钱包组导入
              </button>
              <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={busy} onClick={() => setDialog('keys')} data-testid="open-keys">
                粘贴私钥
              </button>
              {wallets.length > 0 ? (
                <>
                  <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={!canQuery} onClick={() => void queryBalances()} data-testid="query-balances">
                    {bal.querying ? '查询中…' : '查询余额'}
                  </button>
                  <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnDanger}`} disabled={busy} onClick={() => setDialog('clear')} data-testid="clear-wallets">
                    清空
                  </button>
                </>
              ) : null}
            </header>
            {stale ? (
              <p className={tool.warnText} role="status" data-testid="balance-stale">
                余额读取已超过 10 分钟，可能已过期，请重新查询。
              </p>
            ) : null}
            {wallets.length === 0 ? (
              <p className={tool.muted} data-testid="wallets-empty">
                还没有钱包。{groups === 0 ? <>可以先到 <Link to="/wallets">钱包页</Link> 建立钱包组，或直接粘贴私钥。</> : '从钱包组导入，或直接粘贴私钥。'}
              </p>
            ) : (
              <div className={tool.tableWrap} data-testid="wallet-table" tabIndex={0} role="region" aria-label="交易钱包列表">
                <table className={tool.table}>
                  <thead>
                    <tr>
                      <th className={styles.check}>
                        <input
                          type="checkbox"
                          aria-label="全选"
                          disabled={busy}
                          checked={chosen.length === wallets.length}
                          ref={(el) => {
                            if (el) el.indeterminate = chosen.length > 0 && chosen.length < wallets.length
                          }}
                          onChange={() => setSelected(chosen.length === wallets.length ? new Set() : new Set(wallets.map((w) => w.address)))}
                          data-testid="select-all"
                        />
                      </th>
                      <th className={tool.colIdx}>#</th>
                      <th>地址</th>
                      <th className={tool.colAmt}>子币余额（{tokenSymbol}）</th>
                      <th className={tool.colAmt}>母币余额（{baseSymbol}）</th>
                      <th aria-label="操作" />
                    </tr>
                  </thead>
                  <tbody>
                    {wallets.map((w, i) => {
                      const b = bal.balances.get(w.address)
                      return (
                        <tr key={w.address} data-testid="wallet-row">
                          <td className={styles.check}>
                            <input
                              type="checkbox"
                              aria-label={`选择 ${w.address}`}
                              disabled={busy}
                              checked={selected.has(w.address)}
                              onChange={() =>
                                setSelected((prev) => {
                                  const next = new Set(prev)
                                  if (!next.delete(w.address)) next.add(w.address)
                                  return next
                                })
                              }
                            />
                          </td>
                          <td className={tool.colIdx}>{i + 1}</td>
                          <td className={`${tool.mono} ${styles.address}`} title={w.address}>
                            {w.address}
                          </td>
                          <td className={`${tool.colAmt} ${tool.num}`} data-testid="cell-token">
                            {cell(b?.token, tokenDecimals)}
                          </td>
                          <td className={`${tool.colAmt} ${tool.num}`} data-testid="cell-base">
                            {cell(b?.base, baseDecimals)}
                          </td>
                          <td>
                            <button
                              type="button"
                              className={`${ui.btn} ${ui.btnSm} ${ui.btnGhost}`}
                              disabled={busy}
                              aria-label={`移除 ${w.address}`}
                              onClick={() => {
                                setWallets((prev) => prev.filter((x) => x.address !== w.address))
                                setSelected((prev) => new Set([...prev].filter((a) => a !== w.address)))
                              }}
                            >
                              移除
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        <aside className={`${tool.card} ${tool.summary}`} aria-labelledby="step-go" data-testid="summary">
          <header className={tool.stepHead}>
            <span className={tool.stepNo}>3</span>
            <h2 id="step-go" className={tool.cardTitle}>
              设置并交易
            </h2>
            <span className={tool.spacer} />
            <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={busy} onClick={() => setDialog('settings')} data-testid="open-settings">
              修改设置
            </button>
          </header>
          <dl className={tool.sumList} data-testid="sum-list">
            {(
              [
                ['每个钱包数量', amountText],
                ['滑点', `${config.tradeConfig.slippage}%`],
                ['Gas Price', `${config.tradeConfig.gasPrice} Gwei`],
                ['Gas Limit', config.tradeConfig.gasLimit ?? '—'],
                ['每批钱包数', String(config.batchSize)],
                ['批次间隔', `${config.batchDelay} 毫秒`],
                ['DEX', dexName(config.dexMode)],
                ['已选钱包', String(chosen.length)],
              ] as const
            ).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd className={tool.num}>{v}</dd>
              </div>
            ))}
          </dl>
          {trade.run ? (
            <div data-testid="progress">
              <p className={tool.help} role="status">
                正在批量{SIDE_LABEL[trade.run.side]}：{finished} / {trade.run.total}
              </p>
              <div className={styles.bar} role="progressbar" aria-label="交易进度" aria-valuemin={0} aria-valuemax={trade.run.total} aria-valuenow={finished}>
                <span style={{ width: `${(finished / trade.run.total) * 100}%` }} />
              </div>
            </div>
          ) : null}
          {trade.run ? (
            <button type="button" className={`${ui.btn} ${ui.btnDanger}`} disabled={trade.run.stopping} onClick={trade.requestStop} data-testid="stop">
              {trade.run.stopping ? '正在停止…' : `停止${SIDE_LABEL[trade.run.side]}`}
            </button>
          ) : (
            <div className={styles.actions}>
              <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={!!buyProblem} onClick={() => setDialog('buy')} data-testid="buy">
                批量买入
              </button>
              <button type="button" className={`${ui.btn} ${styles.sell}`} disabled={!!sellProblem} onClick={() => setDialog('sell')} data-testid="sell">
                批量卖出
              </button>
            </div>
          )}
          {!busy && (buyProblem || sellProblem) ? (
            <p className={tool.muted} data-testid="problem">
              {buyProblem === sellProblem ? buyProblem : [buyProblem && `买入：${buyProblem}`, sellProblem && `卖出：${sellProblem}`].filter(Boolean).join('；')}
            </p>
          ) : null}
          <p className={tool.help}>{busy ? '停止只影响还没开始的批次，当前批次会执行完。' : '点击后先核对，再发送。交易一经上链无法撤回。'}</p>
        </aside>
      </div>

      {trade.rows.length > 0 ? (
        <ResultsTable
          rows={trade.rows}
          meta={meta}
          busy={busy}
          onClear={trade.clearRows}
          onSelectFailed={(addresses) => {
            const failed = new Set(addresses)
            const next = wallets.filter((w) => failed.has(w.address))
            setSelected(new Set(next.map((w) => w.address)))
            toast('info', `已选中 ${next.length} 个失败的钱包`)
          }}
        />
      ) : null}

      <GroupDialog
        open={dialog === 'group'}
        groups={dialog === 'group' ? loadWalletGroups().groups : []}
        onClose={() => {
          setGroups(loadWalletGroups().groups.length)
          close()
        }}
        onImport={(g) => addWallets(parseWallets(g.wallets.map((w) => w.privateKey).join('\n'), wallets))}
      />
      <KeysDialog open={dialog === 'keys'} existing={wallets} onClose={close} onAdd={addWallets} />
      <SettingsDialog open={dialog === 'settings'} config={config} onClose={close} onSave={update} />
      <ConfirmDialog
        open={dialog === 'clear'}
        title="清空交易钱包"
        message={`从本页移除全部 ${wallets.length} 个钱包。钱包页里的钱包组不受影响；粘贴的私钥需要重新粘贴。`}
        confirmText="清空"
        onConfirm={() => {
          setWallets([])
          setSelected(new Set())
          bal.clear()
        }}
        onClose={close}
      />
      <Dialog
        open={confirmSide !== null}
        title={confirmSide ? `确认批量${SIDE_LABEL[confirmSide]}` : ''}
        onClose={close}
        onSubmit={() => confirmSide && void start(confirmSide)}
        width={480}
        testId="trade-confirm"
        footer={
          <>
            <button type="button" className={ui.btn} onClick={close} autoFocus>
              取消
            </button>
            <button type="submit" className={`${ui.btn} ${confirmSide === 'sell' ? styles.sell : ui.btnPrimary}`} data-testid="confirm-trade">
              发送 {chosen.length} 个钱包的交易
            </button>
          </>
        }
      >
        <dl className={`${tool.sumList} ${styles.confirmList}`}>
          <div>
            <dt>网络</dt>
            <dd>{chainName(chainId)}</dd>
          </div>
          <div>
            <dt>付出</dt>
            <dd className={tool.num}>
              每个钱包 {amountText} {confirmSide === 'sell' ? tokenSymbol : baseSymbol}
            </dd>
          </div>
          <div>
            <dt>得到</dt>
            <dd>{confirmSide === 'sell' ? receiveSymbol : tokenSymbol}</dd>
          </div>
          <div>
            <dt>DEX / 滑点</dt>
            <dd>
              {dexName(config.dexMode)} / {config.tradeConfig.slippage}%
            </dd>
          </div>
        </dl>
        {confirmSide === 'sell' || customBase ? <p className={ui.confirmText}>授权额度不足的钱包会先发送一笔无限额度授权。</p> : null}
        {confirmSide === 'sell' && decimalsDiffer ? (
          <div className={`${ui.notice} ${ui.noticeError}`} role="alert" data-testid="decimals-warning">
            卖出数量按接收代币的精度（{receiveDecimals}）换算，与 {tokenSymbol} 的精度（{tokenDecimals}）不同：填写 1 实际卖出 {soldPerUnit} {tokenSymbol}。
          </div>
        ) : null}
        {confirmSide === 'sell' && wrappedOut ? (
          <p className={ui.confirmText} data-testid="wrapped-note">
            走 V3 时收到的是包装代币（W{native}），不是原生 {native}。
          </p>
        ) : null}
        {highSlippage ? (
          <p className={tool.warnText} data-testid="slippage-warning">
            滑点 {config.tradeConfig.slippage}% 较高：成交价最差可比报价低这么多。
          </p>
        ) : null}
      </Dialog>
    </div>
  )
}
