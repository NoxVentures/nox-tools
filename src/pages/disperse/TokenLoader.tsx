import { useState } from 'react'
import { isAddress, type BaseError } from 'viem'
import { useBytecode } from 'wagmi'
import ui from '../../components/ui.module.css'
import styles from '../../components/tool.module.css'
import { allowanceSpender, type Hex, type TokenInfo } from '../../lib/disperse/logic'
import { useTokenReader } from './useTokenReader'

interface Props {
  chainId: number
  account: Hex
  token: TokenInfo
  onLoaded: (token: TokenInfo) => void
  onError: () => void
}

/*
 * Robots TokenLoader: same checks in the same order, then name / symbol / decimals / balanceOf(account) /
 * allowance(account, generated disperseAddress[chainId]). Any failure resets the token.
 */
export default function TokenLoader({ chainId, account, token, onLoaded, onError }: Props) {
  const [input, setInput] = useState<string>(token.address ?? '')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const spender = allowanceSpender(chainId)
  const { data: code, isLoading: codeLoading } = useBytecode({ address: spender, chainId, query: { enabled: !!spender } })
  const readToken = useTokenReader(chainId, account)

  const submit = async () => {
    if (!isAddress(input)) return setError('代币合约地址无效')
    if (!spender) return setError('当前网络没有登记分发合约地址，无法读取授权额度')
    if (codeLoading) return setError('正在检查分发合约，请稍后再试')
    if (!code || code === '0x') return setError('分发合约地址上没有合约代码')
    setError('')
    setLoading(true)
    try {
      onLoaded(await readToken(input as Hex))
    } catch (e) {
      setError((e as BaseError).shortMessage || (e as Error).message || '读取代币信息失败')
      onError()
    } finally {
      setLoading(false)
    }
  }

  return (
    <form
      className={styles.tokenForm}
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      noValidate
    >
      <label className={ui.label} htmlFor="token-address">
        代币合约地址
      </label>
      <div className={styles.inline}>
        <input
          id="token-address"
          className={`${ui.input} ${styles.mono}`}
          placeholder="0x…"
          value={input}
          onChange={(e) => {
            setInput(e.target.value.trim())
            setError('')
          }}
          disabled={loading}
          aria-invalid={error ? 'true' : undefined}
          spellCheck={false}
          autoComplete="off"
          data-testid="token-input"
        />
        <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`} disabled={loading || !input} data-testid="token-load">
          {loading ? '读取中…' : '读取代币'}
        </button>
      </div>
      {error ? (
        <p className={ui.error} role="alert" data-testid="token-error">
          {error}
        </p>
      ) : null}
    </form>
  )
}
