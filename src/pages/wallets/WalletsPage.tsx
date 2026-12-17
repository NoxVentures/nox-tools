import { useMemo, useState } from 'react'
import ui from '../../components/ui.module.css'
import styles from './wallets.module.css'
import { useWalletGroups } from '../../hooks/useWalletGroups'
import { useToast } from '../../components/Toast'
import { ConfirmDialog } from '../../components/Dialog'
import { AddWalletDialog, CreateGroupDialog, EditGroupDialog, type CreateMode } from './dialogs'
import GroupDetail from './GroupDetail'
import { exportWalletGroups } from '../../lib/wallet/exportXlsx'
import { chainById, loadChainId, saveChainId } from '../../lib/chains'

/*
 * 钱包（NV-205）: Robots /tools/importWallet migrated and redesigned. Same functions — generate, import,
 * add/remove wallets, rename, delete, clear, Excel export, balance query with per-group settings — over local
 * data only. Wallet groups are shared by the other tools (NV-206–208).
 */

type Confirm = { title: string; message: string; confirmText: string; action: () => void } | null

export default function WalletsPage() {
  const toast = useToast()
  const { groups, storage, addGroup, addWallets, removeWallet, renameGroup, deleteGroup, clearAll } = useWalletGroups()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [createMode, setCreateMode] = useState<CreateMode | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [confirm, setConfirm] = useState<Confirm>(null)
  const [chainId, setChainId] = useState(loadChainId)
  const chain = chainById(chainId)

  // Selection: keep the chosen group; fall back to the first one (Robots reset to the first group on every
  // change, which jumped away from the group being edited — HANDOFF NV-125 note).
  const selected = useMemo(() => groups.find((g) => g.id === selectedId) ?? groups[0] ?? null, [groups, selectedId])
  const totalWallets = groups.reduce((n, g) => n + g.walletCount, 0)

  const run = (fn: () => void) => {
    try {
      fn()
    } catch (e) {
      toast('error', e instanceof Error ? e.message : '操作失败')
    }
  }

  const handleExport = () =>
    run(() => {
      const name = exportWalletGroups(groups)
      toast('success', `已导出 ${groups.length} 个钱包组：${name}`)
    })

  return (
    <div className={styles.page}>
      <div className={styles.pageHead}>
        <div>
          <h1 className={styles.pageTitle}>钱包</h1>
          <p className={styles.pageSub}>管理本地钱包组：生成、导入、导出与余额查询。批量分发、批量交易等工具使用这里的钱包组。</p>
        </div>
        <div className={styles.pageActions}>
          <span className={styles.stats} data-testid="stats">
            {groups.length} 个钱包组 · {totalWallets} 个钱包
          </span>
          <button type="button" className={`${ui.btn} ${ui.btnDanger}`} disabled={groups.length === 0} onClick={() =>
            setConfirm({
              title: '清空全部钱包组？',
              message: `将从本浏览器删除全部 ${groups.length} 个钱包组（${totalWallets} 个钱包）及其私钥，无法恢复。请先导出备份。`,
              confirmText: '清空全部',
              action: () =>
                run(() => {
                  clearAll()
                  setSelectedId(null)
                  toast('success', '已清空全部钱包组')
                }),
            })
          }>
            清空全部
          </button>
          <button type="button" className={ui.btn} disabled={groups.length === 0} onClick={handleExport} title="导出为 Excel，含地址与私钥">
            导出 Excel
          </button>
          <button type="button" className={ui.btn} onClick={() => setCreateMode('import')}>
            导入私钥
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => setCreateMode('generate')}>
            生成钱包组
          </button>
        </div>
      </div>

      <div className={ui.notice} data-testid="local-notice">
        <span aria-hidden="true">🔒</span>
        <span>
          私钥只保存在本浏览器（本地存储），不会上传。余额查询只向 RPC 发送地址。清除浏览器数据或换设备会丢失钱包，请用「导出 Excel」备份并妥善保管导出文件。
        </span>
      </div>
      {storage !== 'ok' ? (
        <div className={`${ui.notice} ${ui.noticeError}`} role="alert" data-testid="storage-error">
          {storage === 'corrupt' ? '本地钱包数据无法完整读取，已跳过无法识别的部分。继续操作会覆盖保存。' : '无法写入浏览器本地存储（可能已满或被禁用），刚才的更改未保存。'}
        </div>
      ) : null}

      {groups.length === 0 ? (
        <div className={styles.empty} data-testid="empty-state">
          <h2 className={styles.emptyTitle}>还没有钱包组</h2>
          <p className={styles.emptyText}>随机生成一组新钱包，或粘贴已有私钥导入。从 Robots 迁移时，在原站导出 Excel 后复制私钥列导入即可。</p>
          <div className={styles.emptyActions}>
            <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => setCreateMode('generate')}>
              生成钱包组
            </button>
            <button type="button" className={ui.btn} onClick={() => setCreateMode('import')}>
              导入私钥
            </button>
          </div>
        </div>
      ) : (
        <div className={styles.body}>
          <nav className={styles.groups} aria-label="钱包组">
            <div className={styles.groupsHead}>钱包组</div>
            <ul className={styles.groupList} role="listbox" aria-label="钱包组">
              {groups.map((g) => {
                const active = selected?.id === g.id
                return (
                  <li key={g.id}>
                    <button type="button" role="option" aria-selected={active} className={styles.groupItem} onClick={() => setSelectedId(g.id)} title={g.name}>
                      <span className={styles.groupRow}>
                        <span className={styles.groupName}>{g.name}</span>
                        <span className={styles.groupCount}>{g.walletCount}</span>
                      </span>
                      {g.tag ? <span className={`${ui.tag} ${active ? ui.tagAccent : ''}`}>{g.tag}</span> : null}
                    </button>
                  </li>
                )
              })}
            </ul>
          </nav>
          {selected ? (
            <GroupDetail
              key={selected.id}
              group={selected}
              chain={chain}
              onChainChange={(id) => {
                setChainId(id)
                saveChainId(id)
              }}
              onAddWallet={() => setAddOpen(true)}
              onEdit={() => setEditOpen(true)}
              onDelete={() =>
                setConfirm({
                  title: `删除钱包组「${selected.name}」？`,
                  message: `将从本浏览器删除 ${selected.walletCount} 个钱包及其私钥，无法恢复。请确认已导出备份。`,
                  confirmText: '删除钱包组',
                  action: () =>
                    run(() => {
                      deleteGroup(selected.id)
                      setSelectedId(null)
                      toast('success', '钱包组已删除')
                    }),
                })
              }
              onDeleteWallet={(index) =>
                setConfirm({
                  title: `删除第 ${index + 1} 个钱包？`,
                  message: `地址 ${selected.wallets[index]?.address ?? ''} 及其私钥将从本浏览器删除，无法恢复。请确认已备份私钥。`,
                  confirmText: '删除钱包',
                  action: () =>
                    run(() => {
                      removeWallet(selected.id, index)
                      toast('success', '钱包已删除')
                    }),
                })
              }
            />
          ) : null}
        </div>
      )}

      <CreateGroupDialog
        open={createMode !== null}
        initialMode={createMode ?? 'generate'}
        onClose={() => setCreateMode(null)}
        onCreate={(input, mode) => {
          const created = addGroup(input)
          setSelectedId(created.id)
          setCreateMode(null)
          toast('success', mode === 'generate' ? `已生成 ${created.walletCount} 个钱包` : `已导入 ${created.walletCount} 个钱包`)
        }}
      />
      {selected ? (
        <>
          <AddWalletDialog
            open={addOpen}
            group={selected}
            onClose={() => setAddOpen(false)}
            onAdd={(keys) =>
              run(() => {
                const n = addWallets(selected.id, keys)
                setAddOpen(false)
                toast('success', `已添加 ${n} 个钱包`)
              })
            }
          />
          <EditGroupDialog
            open={editOpen}
            group={selected}
            onClose={() => setEditOpen(false)}
            onSave={(u) =>
              run(() => {
                renameGroup(selected.id, u)
                setEditOpen(false)
                toast('success', '钱包组已更新')
              })
            }
          />
        </>
      ) : null}
      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.title ?? ''}
        message={confirm?.message ?? ''}
        confirmText={confirm?.confirmText ?? '确认'}
        onConfirm={() => confirm?.action()}
        onClose={() => setConfirm(null)}
      />
    </div>
  )
}
