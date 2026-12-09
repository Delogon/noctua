import { useT } from '@renderer/lib/i18n'
import type { MessageSecurityInfo } from '@shared/types'
import { encryptionStatus, shortFingerprint } from './encryption-status'

/**
 * OpenPGP state of a mail: one calm line when all is well (encrypted,
 * signed), a clearly marked notice when something is wrong (signature
 * invalid or from someone else, key missing). Never blocks reading.
 */

export function EncryptionStatus({
  security
}: {
  security: MessageSecurityInfo | null | undefined
}): React.JSX.Element | null {
  const t = useT()
  if (!security) return null
  const status = encryptionStatus(security)
  if (!status) return null
  const alert = status.tone === 'alert'
  const addr = security.signerAddress ?? '?'
  return (
    <div
      role={alert ? 'alert' : 'status'}
      data-encryption-status={status.title}
      style={{
        border: `1px solid ${alert ? 'var(--ac)' : 'var(--hairline)'}`,
        borderLeftWidth: 3,
        borderLeftColor: alert ? 'var(--ac)' : status.tone === 'ok' ? 'var(--ink)' : 'var(--muted)',
        background: 'var(--card-tint)',
        padding: '8px 14px',
        margin: '12px 0'
      }}
    >
      <div style={{ font: `${alert ? 600 : 500} 13px/1.45 var(--serif)`, color: 'var(--ink)' }}>
        {t(status.title, { addr })}
      </div>
      {status.note && (
        <div style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)', marginTop: 3 }}>
          {t(status.note, { fpr: shortFingerprint(security.signerFingerprint) })}
        </div>
      )}
    </div>
  )
}
