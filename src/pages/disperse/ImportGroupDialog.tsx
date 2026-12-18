import { useState } from 'react'
import Dialog from '../../components/Dialog'
import ui from '../../components/ui.module.css'
import { validDefaultAmount } from '../../lib/disperse/logic'

/** Only what this page needs from a wallet group: never the private keys. */
export interface GroupAddresses {
  id: string
  name: string
  tag: string
  addresses: string[]
}

interface Props {
  open: boolean
  groups: GroupAddresses[]
  onClose: () => void
  onImport: (group: GroupAddresses, amount: string) => void
}

/** Robots WalletImportButton (addressOnly): choose a group and a default amount; lines are appended. */
export default function ImportGroupDialog({ open, groups, onClose, onImport }: Props) {
  const [groupId, setGroupId] = useState('')
  const [amount, setAmount] = useState('1')
  const [error, setError] = useState('')
  const group = groups.find((g) => g.id === groupId)

  const close = () => {
    setGroupId('')
    setAmount('1')
    setError('')
    onClose()
  }

  const submit = () => {
    if (!group) return setError('请选择要导入的钱包组')
    if (!validDefaultAmount(amount)) return setError('请输入有效的金额（大于 0）')
    onImport(group, amount)
    close()
  }

  return (
    <Dialog
      open={open}
      title="从钱包组导入地址"
      description="每个钱包生成一行「地址 数量」，追加到收款列表末尾。只读取地址，不读取私钥。"
      onClose={close}
      onSubmit={submit}
      width={460}
      testId="import-dialog"
      footer={
        <>
          <button type="button" className={ui.btn} onClick={close}>
            取消
          </button>
          <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`}>
            导入
          </button>
        </>
      }
    >
      <div className={ui.field}>
        <label className={`${ui.label} ${ui.req}`} htmlFor="import-group">
          钱包组
        </label>
        <select
          id="import-group"
          className={ui.select}
          value={groupId}
          onChange={(e) => {
            setGroupId(e.target.value)
            setError('')
          }}
          data-testid="import-group"
        >
          <option value="">请选择钱包组</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
              {g.tag ? `（${g.tag}）` : ''} · {g.addresses.length} 个钱包
            </option>
          ))}
        </select>
      </div>
      <div className={ui.field}>
        <label className={`${ui.label} ${ui.req}`} htmlFor="import-amount">
          每个地址的数量
        </label>
        <input
          id="import-amount"
          className={ui.input}
          value={amount}
          inputMode="decimal"
          onChange={(e) => {
            setAmount(e.target.value)
            setError('')
          }}
          data-testid="import-amount"
        />
        <span className={ui.help}>导入后仍可在列表里逐行修改。</span>
      </div>
      {group ? (
        <p className={ui.help} data-testid="import-preview">
          将导入 {group.addresses.length} 个地址
        </p>
      ) : null}
      {error ? (
        <p className={ui.error} role="alert" data-testid="import-error">
          {error}
        </p>
      ) : null}
    </Dialog>
  )
}
