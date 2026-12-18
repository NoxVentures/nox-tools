import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import ui from '../../components/ui.module.css'
import tool from '../../components/tool.module.css'
import trade from '../batchtrade/batchtrade.module.css'
import styles from './ctswap.module.css'
import Dialog, { ConfirmDialog } from '../../components/Dialog'
import { useToast } from '../../components/Toast'
import { DEFAULT_CHAIN_ID, chainById, defaultRpcUrl, loadChainId, saveChainId } from '../../lib/chains'
import { STALE_MS, chainName, shortAddr } from '../../lib/format'
import { loadWalletGroups } from '../../lib/wallet/storage'
import { TRADE_CHAIN_IDS, isTradeChain } from '../../lib/batchtrade/contracts'
import { loadBatchTradeConfig } from '../../lib/batchtrade/settings'
import { parseWallets, type ParsedWallets, type TradeWallet } from '../../lib/batchtrade/wallets'
import { commonToken, isNative, isPancake, loadCtSwapConfig, pancakeProblem, saveCtSwapConfig, toBatchTrade, tradeConfigOf, type CtSwapConfig } from '../../lib/ctswap/settings'
import { isLoaded, isPositive, isZero } from '../../lib/ctswap/balances'
import { GroupDialog, KeysDialog } from '../batchtrade/dialogs'
import { useBatchTrade, useNow, useTokenInfo, type TokenState } from '../batchtrade/hooks'
import ResultsTable, { type RunMeta } from '../batchtrade/ResultsTable'
import { CtSettingsDialog, RoutePicker, TokenDialog, routeName } from './dialogs'
import { useCtBalances } from './useCtBalances'

/*
 * CT Swap（NV-208）: Robots /tools/ctswap migrated and redesigned (CHG-29). Same functions: token pair, route,
 * ct-swap-config, wallets from a group or pasted keys, balances + nonce, selection helpers, Pancake batch swap,
 * results. The Pancake routes run the batch trade engine (lib/batchtrade), as Robots does; e2e/parity-ctswap.mjs
 * compares the signed transactions. The OKX route cannot start until the server-side signer exists (NV-218).
 * Addresses always come from the private key (Robots used the first 40 digits of a pasted key as the address, NV-248).
 */

const cut = (s: string) => (s.length > 12 ? `${s.slice(0, 11)}…` : s)

/** Common tokens are known; any other address is read from the contract. */
function useCtToken(chainId: number, address: string, rpcUrl?: string): { info: TokenState; retry: () => void } {
  const known = commonToken(chainId, address)
  const { info, retry } = useTokenInfo(chainId, known ? undefined : address, rpcUrl)
  return { info: known ? { state: 'ready', address: known.address as `0x${string}`, symbol: known.symbol, decimals: known.decimals } : info, retry }
}

function TokenCard({ label, side, address, token, disabled, onOpen, onCopy }: { label: string; side: 'from' | 'to'; address: string; token: { info: TokenState; retry: () => void }; disabled: boolean; onOpen: () => void; onCopy: (a: string) => void }) {
  const { info } = token
  return (
    <div className={styles.side}>
      <button type="button" className={styles.token} disabled={disabled} onClick={onOpen} data-testid={`${side}-token`}>
        <span className={tool.help}>{label}</span>
        <span className={styles.tokenSymbol} title={info.state === 'ready' ? info.symbol : undefined}>
          {!address ? '选择代币' : info.state === 'ready' ? info.symbol || '无符号' : info.state === 'loading' ? '读取中…' : shortAddr(address)}
        </span>
      </button>
      <div className={styles.tokenMeta} data-testid={`${side}-info`}>
        {!address ? (
          '尚未选择'
        ) : info.state === 'error' ? (
          <>
            <span className={ui.error} role="alert">
              读取失败：{info.reason}
            </span>
            <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={token.retry}>
              重试
            </button>
          </>
        ) : info.state === 'idle' ? (
          <span className={ui.error}>合约地址格式无效</span>
        ) : (
          <>
            {isNative(address) ? (
              <span>原生代币</span>
            ) : (
              <button type="button" className={trade.copy} title={`复制 ${address}`} onClick={() => onCopy(address)}>
                {shortAddr(address)}
              </button>
            )}
            {info.state === 'ready' ? <span>精度 {info.decimals}</span> : null}
          </>
        )}
      </div>
    </div>
  )
}

export default function CtSwapPage() {
  const toast = useToast()
  const [config, setConfig] = useState<CtSwapConfig>(loadCtSwapConfig)
  const update = useCallback((patch: Partial<CtSwapConfig>) => setConfig((prev) => ({ ...prev, ...patch })), [])
  useEffect(() => saveCtSwapConfig(config), [config])

  const [chainId, setChainId] = useState(() => {
    const saved = loadChainId()
    return isTradeChain(saved) ? saved : DEFAULT_CHAIN_ID
  })
  const native = chainById(chainId).nativeCurrency.symbol
  const customRpc = config.customRpc || undefined
  const rpcUrl = customRpc ?? defaultRpcUrl(chainById(chainId))

  const [wallets, setWallets] = useState<TradeWallet[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [groups, setGroups] = useState(() => loadWalletGroups().groups.length)
  const [dialog, setDialog] = useState<'from' | 'to' | 'group' | 'keys' | 'settings' | 'remove' | 'confirm' | null>(null)
  const [meta, setMeta] = useState<Map<string, RunMeta>>(new Map())
  const close = () => setDialog(null)

  const from = useCtToken(chainId, config.fromToken, customRpc)
  const to = useCtToken(chainId, config.toToken, customRpc)
  const bal = useCtBalances(`${chainId}:${customRpc ?? ''}`)
  const run = useBatchTrade(`${chainId}:${config.toToken}`)
  const busy = run.run !== null
  const now = useNow(bal.at > 0)
  const stale = bal.at > 0 && now - bal.at > STALE_MS

  // Robots takes the wallets per batch from the batch trade tool's settings; shown in the summary.
  const [batchSize] = useState(() => Number(loadBatchTradeConfig().batchSize))
  const pancake = isPancake(config.dexType)
  const tc = tradeConfigOf(config)
  const toSymbol = to.info.state === 'ready' && to.info.symbol ? cut(to.info.symbol) : '目标代币'
  const fromSymbol = from.info.state === 'ready' && from.info.symbol ? cut(from.info.symbol) : '源代币'
  // Pancake ignores the source token (as Robots): the page must say what is really spent.
  const paysOther = pancake && !!config.fromToken && !isNative(config.fromToken)

  const chosen = useMemo(() => wallets.filter((w) => selected.has(w.address)), [wallets, selected])
  const noGas = chosen.filter((w) => isZero(bal.balances.get(w.address))).length
  const records = useMemo(() => {
    const m = new Map<string, { ok: number; bad: number; open: number }>()
    for (const r of run.rows) {
      const c = m.get(r.address) ?? { ok: 0, bad: 0, open: 0 }
      if (r.status === 'success') c.ok += 1
      else if (r.status === 'failed') c.bad += 1
      else c.open += 1
      m.set(r.address, c)
    }
    return m
  }, [run.rows])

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

  const amountText =
    config.amountMode === 'fixed'
      ? config.fixedAmount
        ? String(config.fixedAmount)
        : '未设置'
      : config.amountMode === 'random'
        ? config.randomAmountMax
          ? `${config.randomAmountMin ?? 0} – ${config.randomAmountMax}（随机）`
          : '未设置'
        : config.amountMode === 'all'
          ? '全部余额'
          : '不支持的模式'

  const problem = ((): string | undefined => {
    if (!pancake) return 'OKX 未接通：服务端代签上线前不能开始交易，可改用 Pancake 路由。'
    const c = pancakeProblem(config, chainId)
    if (c) return c
    for (const [name, t] of [['源代币', from], ['目标代币', to]] as const) {
      if (t.info.state === 'loading') return `正在读取${name}信息`
      if (t.info.state !== 'ready') return `${name}信息读取失败，请检查地址或网络`
    }
    if (wallets.length === 0) return '请先添加钱包'
    if (chosen.length === 0) return '请至少选择一个钱包'
    if (bal.querying) return '正在查询余额'
    if (!chosen.every((w) => isLoaded(bal.balances.get(w.address)))) return bal.at > 0 ? '部分已选钱包的余额未知，请重新查询' : '请先查询钱包余额再开始交易'
    return undefined
  })()

  const addWallets = (parsed: ParsedWallets) => {
    setWallets((prev) => [...prev, ...parsed.added])
    setSelected((prev) => new Set([...prev, ...parsed.added.map((w) => w.address)]))
    if (parsed.added.length === 0) toast('warning', '这组钱包已经都在列表中')
    else toast('success', `已添加 ${parsed.added.length} 个钱包${parsed.duplicates ? `，跳过重复 ${parsed.duplicates} 个` : ''}`)
  }
  const removeWallets = (gone: Set<string>) => {
    setWallets((prev) => prev.filter((w) => !gone.has(w.address)))
    setSelected((prev) => new Set([...prev].filter((a) => !gone.has(a))))
  }
  const pick = (test: (w: TradeWallet) => boolean) => setSelected(new Set(wallets.filter(test).map((w) => w.address)))

  const queryBalances = async () => {
    if (!rpcUrl) return toast('error', '未配置 RPC 节点')
    const failed = await bal.query(rpcUrl, chainId, wallets.map((w) => w.address))
    if (failed === undefined) return
    if (failed > 0) toast('warning', `余额查询完成，${failed} 个钱包有查询失败项`)
    else toast('success', `余额查询完成，共 ${wallets.length} 个钱包`)
  }

  const copy = (text: string) =>
    void navigator.clipboard.writeText(text).then(
      () => toast('success', '已复制'),
      () => toast('error', '复制失败'),
    )

  const start = async () => {
    close()
    const m: RunMeta = { input: native, output: toSymbol, outDecimals: to.info.state === 'ready' ? to.info.decimals : 18 }
    try {
      const result = await run.execute(chainId, chosen, 'buy', toBatchTrade(config, batchSize), (id) => setMeta((prev) => new Map(prev).set(id, m)))
      if (!result) return
      const ok = result.rows.filter((r) => r.status === 'success').length
      const bad = result.rows.filter((r) => r.status === 'failed').length
      const open = result.rows.length - ok - bad
      const skipped = chosen.length - result.started
      toast(bad || open || skipped ? 'warning' : 'success', `批量兑换结束：成功 ${ok}，失败 ${bad}${open ? `，待确认 ${open}` : ''}${skipped ? `，已停止，未执行 ${skipped}` : ''}`)
    } catch (e) {
      const text = e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message).split('\n')[0] : '未知错误'
      toast('error', `批量兑换未能开始：${text}`)
    }
  }

  const cell = (value: string | number | null | undefined, missing = '未查询') =>
    value === undefined ? <span className={tool.muted}>{missing}</span> : value === null ? <span className={tool.bad}>查询失败</span> : value

  const finished = run.run ? run.rows.filter((r) => r.id.startsWith(`${run.run!.id}:`) && r.status !== 'running').length : 0

  const summary: [string, string][] = [
    ['路由', routeName(config.dexType)],
    ['每个钱包数量', amountText],
    ['滑点', `${config.slippage}%`],
    ['Gas Price', pancake ? `${tc.gasPrice} Gwei` : config.gasPriceMode === 'fixed' ? `${config.gasPriceFixed} Gwei` : '自动'],
    ['Gas Limit', tc.gasLimit ?? '自动'],
    ...(pancake
      ? ([['每批钱包数（同批量交易设置）', String(batchSize)]] as [string, string][])
      : ([
          ['循环次数', String(config.loopCount)],
          ['每批并发钱包数', String(config.threads)],
          ['批次随机延迟', config.randomDelay ? `${config.delayMin}–${config.delayMax} 秒` : '关闭'],
        ] as [string, string][])),
    ['已选钱包', String(chosen.length)],
  ]

  return (
    <div className={`${tool.page} ${trade.page}`} data-testid="ctswap">
      <div className={tool.pageHead}>
        <div>
          <h1 className={tool.pageTitle}>CT Swap</h1>
          <p className={tool.pageSub}>选择一对代币和路由，用一组钱包批量兑换。</p>
        </div>
        <div className={tool.pageActions}>
          <label className={tool.srOnly} htmlFor="ct-network">
            网络
          </label>
          <select
            id="ct-network"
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
          <section className={tool.card} aria-labelledby="ct-pair">
            <header className={tool.stepHead}>
              <span className={tool.stepNo}>1</span>
              <h2 id="ct-pair" className={tool.cardTitle}>
                交易对与路由
              </h2>
            </header>
            <div className={styles.pair}>
              <TokenCard label="源代币" side="from" address={config.fromToken} token={from} disabled={busy} onOpen={() => setDialog('from')} onCopy={copy} />
              <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={busy} aria-label="交换源代币和目标代币" title="交换源代币和目标代币" onClick={() => update({ fromToken: config.toToken, toToken: config.fromToken })} data-testid="swap-tokens">
                ⇄
              </button>
              <TokenCard label="目标代币" side="to" address={config.toToken} token={to} disabled={busy} onOpen={() => setDialog('to')} onCopy={copy} />
            </div>
            <RoutePicker value={config.dexType} disabled={busy} onChange={(dexType) => update({ dexType })} />
            {!pancake ? (
              <p className={`${tool.warnText} ${styles.payNote}`} role="status" data-testid="okx-notice">
                OKX 未接通。服务端代签上线后才能使用这条路由，其余设置可以照常保存。
              </p>
            ) : paysOther ? (
              <p className={`${tool.warnText} ${styles.payNote}`} role="status" data-testid="pay-note">
                Pancake 路由不会花费 {fromSymbol}：无论源代币选什么，都只用 {native} 买入 {toSymbol}，数量按 {native} 计算。
              </p>
            ) : null}
          </section>

          <section className={tool.card} aria-labelledby="ct-wallets">
            <header className={`${tool.stepHead} ${trade.walletHead}`}>
              <span className={tool.stepNo}>2</span>
              <h2 id="ct-wallets" className={tool.cardTitle}>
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
                <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={busy || bal.querying} onClick={() => void queryBalances()} data-testid="query-balances">
                  {bal.querying ? '查询中…' : '查询余额'}
                </button>
              ) : null}
            </header>
            {wallets.length === 0 ? (
              <p className={tool.muted} data-testid="wallets-empty">
                还没有钱包。{groups === 0 ? <>可以先到 <Link to="/wallets">钱包页</Link> 建立钱包组，或直接粘贴私钥。</> : '从钱包组导入，或直接粘贴私钥。'}
              </p>
            ) : (
              <>
                <div className={styles.pickRow} role="group" aria-label="批量选择">
                  <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={busy || bal.at === 0} onClick={() => pick((w) => isZero(bal.balances.get(w.address)))} data-testid="pick-zero">
                    余额为 0
                  </button>
                  <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={busy || bal.at === 0} onClick={() => pick((w) => isPositive(bal.balances.get(w.address)))} data-testid="pick-positive">
                    余额大于 0
                  </button>
                  <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={busy} onClick={() => pick((w) => !selected.has(w.address))} data-testid="pick-invert">
                    反选
                  </button>
                  <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={busy || ![...records.values()].some((r) => r.bad > 0)} onClick={() => pick((w) => (records.get(w.address)?.bad ?? 0) > 0)} data-testid="pick-failed">
                    有失败的
                  </button>
                  <span className={tool.spacer} />
                  <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnDanger}`} disabled={busy || chosen.length === 0} onClick={() => setDialog('remove')} data-testid="remove-selected">
                    移除选中
                  </button>
                </div>
                {stale ? (
                  <p className={tool.warnText} role="status" data-testid="balance-stale">
                    余额读取已超过 10 分钟，可能已过期，请重新查询。
                  </p>
                ) : null}
                <div className={tool.tableWrap} data-testid="wallet-table" tabIndex={0} role="region" aria-label="交易钱包列表">
                  <table className={`${tool.table} ${styles.wallets}`}>
                    <thead>
                      <tr>
                        <th className={trade.check}>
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
                        <th className={tool.colAmt}>Nonce</th>
                        <th className={tool.colAmt}>{native}</th>
                        <th className={tool.colAmt}>USDT</th>
                        <th>执行结果</th>
                        <th aria-label="操作" />
                      </tr>
                    </thead>
                    <tbody>
                      {wallets.map((w, i) => {
                        const b = bal.balances.get(w.address)
                        const r = records.get(w.address)
                        return (
                          <tr key={w.address} data-testid="wallet-row">
                            <td className={trade.check}>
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
                            <td className={`${tool.mono} ${trade.address} ${styles.address}`} title={w.address}>
                              <button type="button" className={trade.copy} onClick={() => copy(w.address)} aria-label={`复制 ${w.address}`}>
                                {w.address}
                              </button>
                            </td>
                            <td className={`${tool.colAmt} ${tool.num}`} data-testid="cell-nonce">
                              {cell(b?.nonce)}
                            </td>
                            <td className={`${tool.colAmt} ${tool.num}`} data-testid="cell-native">
                              {cell(b?.native)}
                            </td>
                            <td className={`${tool.colAmt} ${tool.num}`} data-testid="cell-usdt">
                              {cell(b?.usdt, chainId === 56 ? '未查询' : '仅 BSC')}
                            </td>
                            <td data-testid="cell-records">
                              {r ? (
                                <>
                                  {r.ok ? <span className={tool.ok}>成功 {r.ok} </span> : null}
                                  {r.bad ? <span className={tool.bad}>失败 {r.bad} </span> : null}
                                  {r.open ? <span className={tool.muted}>进行中 {r.open}</span> : null}
                                </>
                              ) : (
                                <span className={tool.muted}>待执行</span>
                              )}
                            </td>
                            <td>
                              <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnGhost}`} disabled={busy} aria-label={`移除 ${w.address}`} onClick={() => removeWallets(new Set([w.address]))}>
                                移除
                              </button>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </div>

        <aside className={`${tool.card} ${tool.summary}`} aria-labelledby="ct-go" data-testid="summary">
          <header className={tool.stepHead}>
            <span className={tool.stepNo}>3</span>
            <h2 id="ct-go" className={tool.cardTitle}>
              设置并交易
            </h2>
            <span className={tool.spacer} />
            <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={busy} onClick={() => setDialog('settings')} data-testid="open-settings">
              修改设置
            </button>
          </header>
          <dl className={tool.sumList} data-testid="sum-list">
            {summary.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd className={tool.num}>{v}</dd>
              </div>
            ))}
          </dl>
          {run.run ? (
            <>
              <div data-testid="progress">
                <p className={tool.help} role="status">
                  正在批量兑换：{finished} / {run.run.total}
                </p>
                <div className={trade.bar} role="progressbar" aria-label="交易进度" aria-valuemin={0} aria-valuemax={run.run.total} aria-valuenow={finished}>
                  <span style={{ width: `${(finished / run.run.total) * 100}%` }} />
                </div>
              </div>
              <button type="button" className={`${ui.btn} ${ui.btnDanger}`} disabled={run.run.stopping} onClick={run.requestStop} data-testid="stop">
                {run.run.stopping ? '正在停止…' : '停止'}
              </button>
            </>
          ) : (
            <button type="button" className={`${ui.btn} ${ui.btnPrimary} ${styles.start}`} disabled={!!problem} aria-describedby={problem ? 'ct-problem' : undefined} onClick={() => setDialog('confirm')} data-testid="start">
              开始交易
            </button>
          )}
          {!busy && problem ? (
            <p id="ct-problem" className={tool.muted} data-testid="problem">
              {problem}
            </p>
          ) : null}
          <p className={tool.help}>{busy ? '停止只影响还没开始的批次，当前批次会执行完。' : '点击后先核对，再发送。交易一经上链无法撤回。'}</p>
        </aside>
      </div>

      {run.rows.length > 0 ? (
        <ResultsTable
          rows={run.rows}
          meta={meta}
          busy={busy}
          onClear={run.clearRows}
          onSelectFailed={(addresses) => {
            const failed = new Set<string>(addresses)
            pick((w) => failed.has(w.address))
          }}
        />
      ) : null}

      <TokenDialog open={dialog === 'from' || dialog === 'to'} side={dialog === 'to' ? 'to' : 'from'} chainId={chainId} onClose={close} onPick={(address) => update(dialog === 'to' ? { toToken: address } : { fromToken: address })} />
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
      <CtSettingsDialog open={dialog === 'settings'} config={config} onClose={close} onSave={update} />
      <ConfirmDialog
        open={dialog === 'remove'}
        title="移除选中的钱包"
        message={`从本页移除已选的 ${chosen.length} 个钱包。钱包页里的钱包组不受影响；粘贴的私钥需要重新粘贴。`}
        confirmText="移除"
        onConfirm={() => removeWallets(new Set(chosen.map((w) => w.address)))}
        onClose={close}
      />
      <Dialog
        open={dialog === 'confirm'}
        title="确认批量兑换"
        onClose={close}
        onSubmit={() => void start()}
        width={480}
        testId="ct-confirm"
        footer={
          <>
            <button type="button" className={ui.btn} onClick={close} autoFocus>
              取消
            </button>
            <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`} data-testid="confirm-trade">
              发送 {chosen.length} 个钱包的交易
            </button>
          </>
        }
      >
        <dl className={`${tool.sumList} ${trade.confirmList}`}>
          <div>
            <dt>网络</dt>
            <dd>{chainName(chainId)}</dd>
          </div>
          <div>
            <dt>付出</dt>
            <dd className={tool.num} data-testid="confirm-pay">
              每个钱包 {amountText} {native}
            </dd>
          </div>
          <div>
            <dt>得到</dt>
            <dd>{toSymbol}</dd>
          </div>
          <div>
            <dt>路由 / 滑点</dt>
            <dd>
              {routeName(config.dexType)} / {config.slippage}%
            </dd>
          </div>
          <div>
            <dt>Gas Price / Limit</dt>
            <dd className={tool.num}>
              {tc.gasPrice} Gwei / {tc.gasLimit ?? '自动'}
            </dd>
          </div>
        </dl>
        {paysOther ? (
          <p className={`${tool.warnText} ${styles.warn}`} role="alert" data-testid="confirm-pay-note">
            源代币选的是 {fromSymbol}，但 Pancake 路由实际花费的是 {native}，数量也按 {native} 计算。
          </p>
        ) : null}
        {noGas > 0 ? (
          <p className={`${tool.warnText} ${styles.warn}`} data-testid="no-gas">
            有 {noGas} 个钱包的 {native} 余额为 0，可能无法支付 Gas。
          </p>
        ) : null}
        {config.slippage >= 20 ? <p className={`${tool.warnText} ${styles.warn}`}>滑点 {config.slippage}% 较高：成交价最差可比报价低这么多。</p> : null}
      </Dialog>
    </div>
  )
}
