import { Link } from 'react-router-dom'
import ui from '../../components/ui.module.css'
import tool from '../../components/tool.module.css'
import sui from '../../components/sui/sui.module.css'
import styles from './suicoin.module.css'
import { NETWORK_LABEL, suiTxUrl } from '../../lib/sui/network'
import { WAIT_LIMIT_SECONDS } from '../../lib/sui/submit'
import type { CoinRecord } from '../../lib/sui/coin/plan'
import type { RecordView } from '../../lib/sui/recordStore'
import { STATUS_LABEL, disperseLink, expectedType, exportCoin } from './status'

function Row({ label, value, mono, testId }: { label: string; value: string | undefined; mono?: boolean; testId?: string }) {
  return (
    <div className={mono ? sui.wide : undefined}>
      <dt>{label}</dt>
      <dd className={mono ? tool.mono : styles.text} data-testid={testId}>
        {value || '—'}
      </dd>
    </div>
  )
}

/** The compiled coin before publishing, or the latest publication of this browser. */
export default function CoinPanel({ record, place, title }: { record: CoinRecord; place?: RecordView<CoinRecord>['place']; title: string }) {
  const { metadata: m, status } = record
  const published = status === 'success'
  return (
    <section className={tool.card} aria-labelledby={`coin-${place ? 'record' : 'preview'}`} data-testid={place ? 'coin-record' : 'coin-preview'} data-status={status} data-place={place}>
      <header className={tool.stepHead}>
        <h2 id={`coin-${place ? 'record' : 'preview'}`} className={tool.cardTitle}>
          {title}
        </h2>
        <span className={`${ui.tag} ${published ? ui.tagAccent : ''}`} data-testid="coin-status">
          {STATUS_LABEL[status]}
        </span>
        <span className={tool.spacer} />
        <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => exportCoin(record)} data-testid="export">
          导出记录
        </button>
      </header>

      {place === 'elsewhere' ? (
        <div className={ui.notice} data-testid="record-elsewhere">
          另一个标签页正在发布这个代币，这里只显示进度。请保持那个标签页打开。
        </div>
      ) : null}
      {status === 'publishing' && place === 'here' ? (
        <div className={ui.notice} role="status" data-testid="publishing">
          {record.digest ? '交易已构建，正在等待链上结果。' : '正在构建交易。'}请保持本标签页打开，不要重复发布。节点 {WAIT_LIMIT_SECONDS} 秒没有回应会停止等待，不会重发。
        </div>
      ) : null}
      {record.error ? (
        <div className={`${ui.notice} ${status === 'unknown' ? ui.noticeWarn : ui.noticeError}`} role="alert" data-testid="record-error">
          <div>
            {record.error}。
            {record.reason ? (
              <p className={sui.reason} data-testid="record-reason">
                原因：{record.reason}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
      {published && !record.coinType ? (
        <div className={`${ui.notice} ${ui.noticeWarn}`} role="alert" data-testid="no-type">
          <span>交易已成功，但节点没有返回合约地址。请打开交易查看 Package ID。</span>
        </div>
      ) : null}

      <dl className={tool.facts}>
        {status === 'ready' ? (
          <Row label="预计 Coin Type" value={expectedType(m.moduleName, m.typeName)} mono />
        ) : (
          <Row label="Coin Type" value={record.coinType} mono testId="coin-type" />
        )}
        <Row label="发行账户" value={record.sender} mono />
        <Row label="网络" value={NETWORK_LABEL[record.network]} />
        <Row label="名称" value={m.name} />
        <Row label="符号" value={m.symbol} />
        <Row label="精度" value={String(m.decimals)} />
        <Row label="初始供应量" value={m.initialSupply} />
        <Row label="代币信息" value={m.freezeMetadata ? '永久冻结' : '可修改，归发行账户'} />
        <Row label="增发与升级权限" value="保留，归发行账户" />
        <Row label="描述" value={m.description} />
        <Row label="图标链接" value={m.iconUrl} mono />
        {status === 'ready' ? null : (
          <>
            <Row label="Package ID" value={record.packageId} mono testId="package-id" />
            <Row label="TreasuryCap（增发权）" value={record.treasuryCap} mono testId="treasury-cap" />
            <Row label="Metadata ID" value={record.metadataId} mono testId="metadata-id" />
            <Row label="UpgradeCap（升级权）" value={record.upgradeCap} mono testId="upgrade-cap" />
            <div className={sui.wide}>
              <dt>交易</dt>
              <dd className={tool.mono}>
                {record.digest ? (
                  <a className={sui.link} href={suiTxUrl(record.network, record.digest)} target="_blank" rel="noopener noreferrer" data-testid="tx">
                    {record.digest} ↗
                  </a>
                ) : (
                  '—'
                )}
              </dd>
            </div>
          </>
        )}
      </dl>

      {published && record.coinType ? (
        <div className={styles.next}>
          <Link to={disperseLink(record)} className={`${ui.btn} ${ui.btnPrimary}`} data-testid="use-coin">
            用此代币去分发
          </Link>
          <span className={tool.help}>会带上 Coin Type、精度和网络，私钥和 RPC 需要重新填写。</span>
        </div>
      ) : null}
      {place ? <p className={tool.help}>记录只存在本浏览器，下次发布时会被替换。导出文件包含 RPC 地址，不包含私钥。</p> : null}
    </section>
  )
}
