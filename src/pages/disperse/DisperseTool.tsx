import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useAccount, useBalance, useConnect, useDisconnect, useSwitchChain } from 'wagmi'
import ui from '../../components/ui.module.css'
import styles from '../../components/tool.module.css'
import { useToast } from '../../components/Toast'
import { CHAINS } from '../../lib/chains'
import { loadWalletGroups } from '../../lib/wallet/storage'
import {
  appendLines,
  buildCall,
  disperseMessage,
  parseRecipients,
  totalOf,
  unrecognizedLines,
  walletGroupLines,
  type Asset,
  type Hex,
  type TokenInfo,
} from '../../lib/disperse/logic'
import { useDisperseContract } from './useDisperseContract'
import DeployPanel from './DeployPanel'
import TokenLoader from './TokenLoader'
import { useTokenReader } from './useTokenReader'
import ImportGroupDialog, { type GroupAddresses } from './ImportGroupDialog'
import TxButton from './TxButton'
import { STALE_MS, amount, chainName, shortAddr } from '../../lib/format'

/*
 * 批量分发（NV-206）: Robots /tools/disperse (DisperseToken) migrated and redesigned (CHG-29). Same functions:
 * connect a browser wallet, verify / deploy the Disperse contract, send the native coin or load an ERC20,
 * enter `address amount` lines or import a wallet group, approve / revoke, disperse. Parsing, amounts and
 * contract calls are the Robots logic (lib/disperse/logic.ts). The wallet signs; no key is held here.
 */

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return undefined
    const t = window.setInterval(() => setNow(Date.now()), 30 * 1000)
    return () => window.clearInterval(t)
  }, [active])
  return now
}

function readGroups(): GroupAddresses[] {
  return loadWalletGroups().groups.map((g) => ({ id: g.id, name: g.name, tag: g.tag, addresses: g.wallets.map((w) => w.address) }))
}

export default function DisperseTool() {
  const toast = useToast()
  const { address, isConnected, status, chainId: walletChainId } = useAccount()
  const { connectors, connect, isPending: connecting, error: connectError } = useConnect()
  const { disconnect } = useDisconnect()
  const { switchChain, isPending: switching } = useSwitchChain()

  const supported = CHAINS.some((c) => c.id === walletChainId)
  const chainId = isConnected && supported ? walletChainId : undefined
  const chain = CHAINS.find((c) => c.id === chainId)

  const [customAddress, setCustomAddress] = useState<Hex | undefined>(undefined)
  const { status: contract, recheck } = useDisperseContract(chainId, customAddress)
  const contractAddress = contract.state === 'found' ? contract.address : undefined

  const [asset, setAsset] = useState<Asset>('ether')
  const [token, setToken] = useState<TokenInfo>({})
  const [tokenAt, setTokenAt] = useState(0)
  const [text, setText] = useState('')
  const [importOpen, setImportOpen] = useState(false)
  const [groups, setGroups] = useState<GroupAddresses[]>(readGroups)

  const native = useBalance({ address, chainId, query: { enabled: !!address && !!chainId } })
  const now = useNow(isConnected)

  // Token data belongs to one account on one network: drop it when either changes.
  useEffect(() => {
    setToken({})
    setTokenAt(0)
  }, [chainId, address])

  const tokenReady = !!(token.address && token.decimals !== undefined && token.symbol)
  const decimals = asset === 'token' ? (token.decimals ?? 18) : 18
  const inputReady = asset === 'ether' || tokenReady
  const recipients = useMemo(() => (inputReady ? parseRecipients(text, decimals) : []), [inputReady, text, decimals])
  const ignored = useMemo(() => (inputReady ? unrecognizedLines(text, decimals) : []), [inputReady, text, decimals])

  const symbol = asset === 'token' ? token.symbol || '???' : (chain?.nativeCurrency.symbol ?? 'ETH')
  const balance = asset === 'token' ? token.balance : native.data?.value
  const balanceAt = asset === 'token' ? tokenAt : native.dataUpdatedAt
  const balanceStale = balance !== undefined && balanceAt > 0 && now - balanceAt > STALE_MS
  const total = totalOf(recipients)
  const left = balance !== undefined ? balance - total : undefined
  const allowance = token.allowance ?? 0n
  const message = disperseMessage(asset, total, balance, token.allowance)

  const readToken = useTokenReader(chainId ?? 0, (address ?? '0x') as Hex)
  const refreshToken = useCallback(async () => {
    if (!token.address) return
    try {
      setToken(await readToken(token.address))
      setTokenAt(Date.now())
    } catch {
      toast('error', '刷新代币信息失败')
    }
  }, [readToken, token.address, toast])

  const afterTx = useCallback(() => {
    void native.refetch()
    if (asset === 'token') void refreshToken()
  }, [native, asset, refreshToken])

  const injected = connectors[0]
  const hasProvider = typeof window !== 'undefined' && 'ethereum' in window && !!(window as { ethereum?: unknown }).ethereum

  // ---- header: wallet -----------------------------------------------------------------------------
  const walletBar = isConnected && address ? (
    <div className={styles.wallet} data-testid="wallet-bar">
      <label className={styles.srOnly} htmlFor="wallet-network">
        钱包网络
      </label>
      <select
        id="wallet-network"
        className={`${ui.select} ${styles.netSelect}`}
        value={supported ? String(walletChainId) : ''}
        disabled={switching}
        onChange={(e) => switchChain({ chainId: Number(e.target.value) }, { onError: (err) => toast('error', err.message.split('\n')[0] || '切换网络失败') })}
        data-testid="network-select"
      >
        {!supported ? <option value="">不支持的网络（{walletChainId}）</option> : null}
        {CHAINS.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      <span className={styles.account} title={address} data-testid="wallet-address">
        {shortAddr(address)}
      </span>
      <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => disconnect()}>
        断开
      </button>
    </div>
  ) : (
    <button
      type="button"
      className={`${ui.btn} ${ui.btnPrimary}`}
      disabled={connecting || status === 'reconnecting' || !injected}
      onClick={() => injected && connect({ connector: injected })}
      data-testid="connect-btn"
    >
      {connecting || status === 'reconnecting' ? '连接中…' : '连接钱包'}
    </button>
  )

  // ---- body ---------------------------------------------------------------------------------------
  let body: ReactNode
  if (!isConnected) {
    body = (
      <div className={styles.empty} data-testid="state-disconnected">
        <h2 className={styles.emptyTitle}>{status === 'reconnecting' || status === 'connecting' ? '正在连接钱包…' : '连接浏览器钱包后开始'}</h2>
        <p className={styles.emptyText}>分发交易由你的浏览器钱包（如 MetaMask）签名并支付 Gas。连接后会检查当前网络上的 Disperse 合约。</p>
        {!hasProvider ? (
          <div className={`${ui.notice} ${ui.noticeWarn} ${styles.emptyNotice}`} role="alert" data-testid="no-provider">
            未检测到浏览器钱包扩展。请安装或启用 MetaMask 等钱包后刷新本页。
          </div>
        ) : null}
        {connectError ? (
          <p className={ui.error} role="alert" data-testid="connect-error">
            连接失败：{connectError.message.split('\n')[0]}
          </p>
        ) : null}
        <button
          type="button"
          className={`${ui.btn} ${ui.btnPrimary}`}
          disabled={connecting || status === 'reconnecting' || !injected}
          onClick={() => injected && connect({ connector: injected })}
        >
          连接钱包
        </button>
      </div>
    )
  } else if (!supported) {
    body = (
      <div className={`${ui.notice} ${ui.noticeWarn}`} role="alert" data-testid="state-unsupported">
        <span>
          钱包当前网络（chainId {walletChainId}）不在支持范围。请切换到：
          {CHAINS.map((c) => (
            <button key={c.id} type="button" className={`${ui.btn} ${ui.btnSm} ${styles.inlineBtn}`} disabled={switching} onClick={() => switchChain({ chainId: c.id })}>
              {c.name}
            </button>
          ))}
        </span>
      </div>
    )
  } else if (contract.state === 'checking' || contract.state === 'idle') {
    body = (
      <div className={styles.card} role="status" data-testid="state-checking">
        <p className={styles.muted}>正在检查 {chainName(chainId)} 上的 Disperse 合约…</p>
        <div className={styles.skeleton} aria-hidden="true" />
        <div className={styles.skeleton} aria-hidden="true" />
      </div>
    )
  } else if (contract.state === 'error') {
    body = (
      <div className={`${ui.notice} ${ui.noticeError}`} role="alert" data-testid="state-contract-error">
        <span>
          合约检查失败（{contract.reason}）。
          <button type="button" className={`${ui.btn} ${ui.btnSm} ${styles.inlineBtn}`} onClick={() => void recheck()}>
            重试
          </button>
        </span>
      </div>
    )
  } else if (contract.state === 'missing') {
    body = <DeployPanel chainId={chainId!} onDeployed={setCustomAddress} onRecheck={() => void recheck()} />
  } else {
    const nativeUnknown = native.isError ? '查询失败' : native.isLoading ? '查询中…' : '—'
    body = (
      <div className={styles.layout}>
        <div className={styles.main}>
          {/* Step 1: asset */}
          <section className={styles.card} aria-labelledby="step-asset">
            <header className={styles.stepHead}>
              <span className={styles.stepNo}>1</span>
              <h2 id="step-asset" className={styles.cardTitle}>
                选择分发的资产
              </h2>
            </header>
            <div className={ui.segmented} role="radiogroup" aria-label="资产类型">
              {(['ether', 'token'] as const).map((a) => (
                <button key={a} type="button" role="radio" aria-checked={asset === a} onClick={() => setAsset(a)} data-testid={`asset-${a}`}>
                  {a === 'ether' ? `原生代币 ${chain?.nativeCurrency.symbol ?? ''}` : 'ERC20 代币'}
                </button>
              ))}
            </div>
            {asset === 'ether' ? (
              <dl className={styles.facts} data-testid="native-facts">
                <div>
                  <dt>钱包余额</dt>
                  <dd className={styles.num} data-testid="native-balance">
                    {native.data ? `${amount(native.data.value, 18)} ${symbol}` : <span className={native.isError ? styles.bad : styles.muted}>{nativeUnknown}</span>}
                    {native.data?.value === 0n ? <span className={styles.warnText}>（余额为 0，请先充值）</span> : null}
                  </dd>
                </div>
              </dl>
            ) : (
              <>
                <TokenLoader
                  key={`${chainId}:${address}`}
                  chainId={chainId!}
                  account={address as Hex}
                  token={token}
                  onLoaded={(t) => {
                    setToken(t)
                    setTokenAt(Date.now())
                  }}
                  onError={() => {
                    setToken({})
                    setTokenAt(0)
                  }}
                />
                {tokenReady ? (
                  <dl className={styles.facts} data-testid="token-facts">
                    <div>
                      <dt>代币</dt>
                      <dd>
                        {token.name} <span className={ui.tag}>{token.symbol}</span>
                      </dd>
                    </div>
                    <div>
                      <dt>精度</dt>
                      <dd className={styles.num}>{token.decimals}</dd>
                    </div>
                    <div>
                      <dt>钱包余额</dt>
                      <dd className={styles.num} data-testid="token-balance">
                        {amount(token.balance ?? 0n, token.decimals ?? 18)} {token.symbol}
                      </dd>
                    </div>
                    <div>
                      <dt>已授权给 Disperse</dt>
                      <dd className={styles.num} data-testid="token-allowance">
                        {allowance >= 2n ** 255n ? '无限' : `${amount(allowance, token.decimals ?? 18)} ${token.symbol}`}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className={styles.muted} data-testid="token-empty">
                    读取代币后显示名称、精度、余额和授权额度。
                  </p>
                )}
              </>
            )}
          </section>

          {/* Step 2: recipients */}
          <section className={styles.card} aria-labelledby="step-recipients" aria-disabled={!inputReady}>
            <header className={styles.stepHead}>
              <span className={styles.stepNo}>2</span>
              <h2 id="step-recipients" className={styles.cardTitle}>
                收款地址与数量
              </h2>
              <span className={styles.spacer} />
              <button
                type="button"
                className={`${ui.btn} ${ui.btnSm}`}
                disabled={!inputReady || groups.length === 0}
                title={groups.length === 0 ? '钱包页还没有钱包组' : undefined}
                onClick={() => {
                  setGroups(readGroups())
                  setImportOpen(true)
                }}
                data-testid="import-open"
              >
                从钱包组导入
              </button>
            </header>
            {!inputReady ? (
              <p className={styles.muted} data-testid="recipients-locked">
                先在上一步读取代币，再填写收款列表（数量按代币精度换算）。
              </p>
            ) : null}
            <label className={styles.srOnly} htmlFor="recipients">
              收款列表
            </label>
            <textarea
              id="recipients"
              className={`${ui.textarea} ${styles.recipients}`}
              value={text}
              disabled={!inputReady}
              spellCheck={false}
              autoComplete="off"
              placeholder={'每行一个：地址 数量\n0x1111…1111 3.141592\n0x2222…2222,2.7182\n0x3333…3333=1.41421'}
              onChange={(e) => setText(e.target.value)}
              data-testid="recipients-input"
            />
            <div className={styles.parseLine} data-testid="parse-line">
              <span>
                已识别 <b className={styles.num}>{recipients.length}</b> 个地址
              </span>
              {ignored.length > 0 ? (
                <span className={styles.warnText} data-testid="parse-ignored">
                  第 {ignored.slice(0, 8).join('、')}
                  {ignored.length > 8 ? ` 等 ${ignored.length} ` : ' '}行无法识别，已忽略
                </span>
              ) : null}
              <span className={styles.help}>分隔符可用空格、逗号、等号、冒号、分号或 Tab。</span>
              {groups.length === 0 ? <span className={styles.help}>钱包页还没有钱包组，导入不可用。</span> : null}
            </div>
          </section>

          {/* Preview */}
          {recipients.length > 0 ? (
            <section className={`${styles.card} ${styles.tableCard}`} aria-labelledby="preview-title" data-testid="preview">
              <header className={styles.stepHead}>
                <h2 id="preview-title" className={styles.cardTitle}>
                  分发明细
                </h2>
                <span className={styles.help}>{recipients.length} 行</span>
              </header>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th className={styles.colIdx}>#</th>
                      <th>地址</th>
                      <th className={styles.colAmt}>数量（{symbol}）</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recipients.map((r, i) => (
                      <tr key={i}>
                        <td className={styles.colIdx}>{i + 1}</td>
                        <td className={styles.mono}>{r.address}</td>
                        <td className={`${styles.colAmt} ${styles.num}`}>{amount(r.value, decimals)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}
        </div>

        {/* Step 3: review & send */}
        <aside className={`${styles.card} ${styles.summary}`} aria-labelledby="step-send" data-testid="summary">
          <header className={styles.stepHead}>
            <span className={styles.stepNo}>3</span>
            <h2 id="step-send" className={styles.cardTitle}>
              确认并发送
            </h2>
          </header>
          <dl className={styles.sumList}>
            <div>
              <dt>网络</dt>
              <dd>{chainName(chainId)}</dd>
            </div>
            <div>
              <dt>分发合约</dt>
              <dd className={styles.mono} title={contract.address} data-testid="contract-address">
                {shortAddr(contract.address)} <span className={ui.tag}>{contract.label}</span>
              </dd>
            </div>
            <div>
              <dt>收款地址</dt>
              <dd className={styles.num} data-testid="sum-count">
                {recipients.length}
              </dd>
            </div>
            <div>
              <dt>合计发送</dt>
              <dd className={styles.num} data-testid="sum-total">
                {inputReady ? `${amount(total, decimals)} ${symbol}` : '—'}
              </dd>
            </div>
            <div>
              <dt>当前余额</dt>
              <dd className={styles.num} data-testid="sum-balance">
                {balance !== undefined ? `${amount(balance, decimals)} ${symbol}` : <span className={styles.muted}>{asset === 'token' ? '—' : nativeUnknown}</span>}
              </dd>
            </div>
            <div>
              <dt>发送后剩余</dt>
              <dd className={`${styles.num} ${left !== undefined && left < 0n ? styles.bad : ''}`} data-testid="sum-left">
                {left !== undefined && inputReady ? `${amount(left, decimals)} ${symbol}` : '—'}
              </dd>
            </div>
          </dl>
          {balanceStale ? (
            <div className={`${ui.notice} ${ui.noticeWarn}`} data-testid="balance-stale">
              <span>
                余额读取已超过 10 分钟，可能已过期。
                <button type="button" className={`${ui.btn} ${ui.btnSm} ${styles.inlineBtn}`} onClick={afterTx}>
                  刷新
                </button>
              </span>
            </div>
          ) : null}
          {recipients.length > 0 && message ? (
            <p className={message === '余额不足' ? styles.bad : styles.warnText} role="status" data-testid="sum-message">
              {message === '余额不足' ? '余额不足，无法发送' : '授权额度不足：请先授权 Disperse 使用该代币'}
            </p>
          ) : null}
          {recipients.length === 0 ? (
            <p className={styles.muted} data-testid="sum-empty">
              在左侧填写至少一行有效的「地址 数量」后可发送。
            </p>
          ) : asset === 'ether' ? (
            <TxButton
              testId="tx-disperse-ether"
              label={`分发 ${symbol}（${recipients.length} 个地址）`}
              primary
              chainId={chainId}
              call={buildCall('disperseEther', recipients, token, contractAddress)}
              disabled={balance === undefined || (balance ?? 0n) - total < 0n}
              onConfirmed={afterTx}
            />
          ) : (
            <>
              <TxButton
                testId="tx-approve"
                label={allowance < total ? '授权 Disperse（无限额度）' : '撤销授权'}
                primary={allowance < total}
                chainId={chainId}
                call={buildCall(allowance < total ? 'approve' : 'deny', recipients, token, contractAddress)}
                onConfirmed={afterTx}
              />
              <TxButton
                testId="tx-disperse-token"
                label={`分发 ${symbol}（${recipients.length} 个地址）`}
                primary={allowance >= total}
                chainId={chainId}
                call={buildCall('disperseToken', recipients, token, contractAddress)}
                disabled={balance === undefined || (balance ?? 0n) - total < 0n || allowance < total}
                onConfirmed={afterTx}
              />
            </>
          )}
          <p className={styles.help}>点击后在钱包中核对并签名。交易一经上链无法撤回。</p>
        </aside>
      </div>
    )
  }

  return (
    <div className={styles.page}>
      <div className={styles.pageHead}>
        <div>
          <h1 className={styles.pageTitle}>批量分发</h1>
          <p className={styles.pageSub}>用 Disperse 合约在一笔交易里把原生代币或 ERC20 分发给多个地址。</p>
        </div>
        <div className={styles.pageActions}>{walletBar}</div>
      </div>
      <div className={ui.notice} data-testid="local-notice">
        <span aria-hidden="true">🔒</span>
        <span>交易由浏览器钱包签名，本页不接触私钥。从钱包组导入时只读取地址。</span>
      </div>
      {body}
      <ImportGroupDialog
        open={importOpen}
        groups={groups}
        onClose={() => setImportOpen(false)}
        onImport={(g, amt) => {
          setText((prev) => appendLines(prev, walletGroupLines(g.addresses, amt)))
          toast('success', `已导入 ${g.addresses.length} 个地址`)
        }}
      />
    </div>
  )
}
