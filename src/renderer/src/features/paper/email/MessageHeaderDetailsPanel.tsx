import type {
  MailAuthenticationStatus,
  MessageDetail,
  MessageHeaderDetails,
  Recipient
} from '@shared/types'
import { useI18n, useT } from '@renderer/lib/i18n'

function fullDate(lang: 'de' | 'en', timestamp: number | null): string {
  if (!timestamp) return '—'
  return new Intl.DateTimeFormat(lang === 'de' ? 'de-DE' : 'en-GB', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short'
  }).format(new Date(timestamp))
}

function byteSize(lang: 'de' | 'en', size: number | null): string {
  if (size === null) return '—'
  return new Intl.NumberFormat(lang === 'de' ? 'de-DE' : 'en-GB', {
    style: 'unit',
    unit: size >= 1024 * 1024 ? 'megabyte' : 'kilobyte',
    maximumFractionDigits: 1
  }).format(size >= 1024 * 1024 ? size / (1024 * 1024) : size / 1024)
}

function addressDomain(address: string): string {
  return address.split('@').at(-1)?.toLowerCase() ?? address.toLowerCase()
}

function sameRecipients(a: Recipient[], b: Recipient[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (recipient, index) => recipient.address.toLowerCase() === b[index]?.address.toLowerCase()
    )
  )
}

function AddressList({ recipients }: { recipients: Recipient[] }): React.JSX.Element {
  if (recipients.length === 0) return <span className="message-details__empty">—</span>
  return (
    <span className="message-details__addresses">
      {recipients.map((recipient, index) => (
        <span className="message-details__address" key={`${recipient.address}-${index}`} dir="ltr">
          {recipient.name && (
            <span className="message-details__address-name">{recipient.name}</span>
          )}
          <span className="message-details__address-email">
            {recipient.name ? `‹${recipient.address}›` : recipient.address}
          </span>
        </span>
      ))}
    </span>
  )
}

function DetailRow({
  label,
  children,
  mono = false
}: {
  label: string
  children: React.ReactNode
  mono?: boolean
}): React.JSX.Element {
  return (
    <div className="message-details__row">
      <dt>{label}</dt>
      <dd className={mono ? 'message-details__mono' : undefined}>{children}</dd>
    </div>
  )
}

function AuthenticationSignal({
  protocol,
  status
}: {
  protocol: 'SPF' | 'DKIM' | 'DMARC'
  status: MailAuthenticationStatus
}): React.JSX.Element {
  const t = useT()
  const tone =
    status === 'pass' ? 'pass' : status === 'unknown' || status === 'none' ? 'unknown' : 'warn'
  const label =
    status === 'pass'
      ? t('mailDetailsAuthPass')
      : status === 'fail'
        ? t('mailDetailsAuthFail')
        : status === 'softfail'
          ? t('mailDetailsAuthSoftfail')
          : status === 'neutral'
            ? t('mailDetailsAuthNeutral')
            : status === 'temperror'
              ? t('mailDetailsAuthTemperror')
              : status === 'permerror'
                ? t('mailDetailsAuthPermerror')
                : status === 'none'
                  ? t('mailDetailsAuthNone')
                  : t('mailDetailsAuthUnknown')
  return (
    <div className="message-auth-signal" data-tone={tone}>
      <span className="message-auth-signal__protocol">{protocol}</span>
      <span className="message-auth-signal__status">{label}</span>
    </div>
  )
}

export function MessageHeaderDetailsPanel({
  message,
  details,
  loading
}: {
  message: MessageDetail
  details: MessageHeaderDetails | undefined
  loading: boolean
}): React.JSX.Element {
  const t = useT()
  const lang = useI18n((state) => state.lang)
  const fallbackFrom = message.fromAddr
    ? [{ name: message.fromName, address: message.fromAddr }]
    : []
  const from = details?.from.length ? details.from : fallbackFrom
  const to = details?.to ?? message.to
  const cc = details?.cc ?? message.cc
  const sender = details?.sender ?? []
  const replyTo = details?.replyTo ?? []
  const senderDiffers = sender.length > 0 && !sameRecipients(sender, from)
  const replyDiffers = replyTo.length > 0 && !sameRecipients(replyTo, from)
  const fromDomain = from[0]?.address ? addressDomain(from[0].address) : null
  const replyDomainMismatch = Boolean(
    fromDomain && replyTo.some((recipient) => addressDomain(recipient.address) !== fromDomain)
  )

  return (
    <div className="message-details">
      <div className="message-details__identity">
        <dl className="message-details__column">
          <DetailRow label={t('mailDetailsFrom')}>
            <AddressList recipients={from} />
          </DetailRow>
          {senderDiffers && (
            <DetailRow label={t('mailDetailsSender')}>
              <AddressList recipients={sender} />
            </DetailRow>
          )}
          {replyDiffers && (
            <DetailRow label={t('mailDetailsReplyTo')}>
              <AddressList recipients={replyTo} />
            </DetailRow>
          )}
        </dl>
        <dl className="message-details__column">
          <DetailRow label={t('mailDetailsTo')}>
            <AddressList recipients={to} />
          </DetailRow>
          {cc.length > 0 && (
            <DetailRow label={t('mailDetailsCc')}>
              <AddressList recipients={cc} />
            </DetailRow>
          )}
          {(details?.bcc.length ?? 0) > 0 && (
            <DetailRow label={t('mailDetailsBcc')}>
              <AddressList recipients={details?.bcc ?? []} />
            </DetailRow>
          )}
        </dl>
      </div>

      <dl className="message-details__facts">
        <DetailRow label={t('mailDetailsSubject')}>
          {details?.subject ?? message.subject ?? '—'}
        </DetailRow>
        <DetailRow label={t('mailDetailsSent')}>
          {fullDate(lang, details?.sentAt ?? message.date)}
        </DetailRow>
        {details?.receivedAt && (
          <DetailRow label={t('mailDetailsReceived')}>
            {fullDate(lang, details.receivedAt)}
          </DetailRow>
        )}
        {details && (
          <DetailRow label={t('mailDetailsSize')}>{byteSize(lang, details.size)}</DetailRow>
        )}
        {details?.messageIdHeader && (
          <DetailRow label={t('mailDetailsMessageId')} mono>
            {details.messageIdHeader}
          </DetailRow>
        )}
      </dl>

      <section className="message-details__security" aria-busy={loading}>
        <div className="sr-only" role="status" aria-live="polite">
          {loading
            ? t('mailDetailsLoading')
            : details?.technicalAvailable
              ? t('mailDetailsLoaded')
              : t('mailDetailsUnavailable')}
        </div>
        <div className="message-details__section-head">
          <span>{t('mailDetailsSecurity')}</span>
          <small>{t('mailDetailsSecurityNote')}</small>
        </div>
        {loading ? (
          <div className="message-details__skeleton" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        ) : details?.technicalAvailable ? (
          <>
            <div className="message-auth-grid">
              <AuthenticationSignal protocol="SPF" status={details.authentication.spf} />
              <AuthenticationSignal protocol="DKIM" status={details.authentication.dkim} />
              <AuthenticationSignal protocol="DMARC" status={details.authentication.dmarc} />
            </div>
            {replyDomainMismatch && (
              <div className="message-details__notice">↳ {t('mailDetailsReplyMismatch')}</div>
            )}
            <dl className="message-details__technical-grid">
              {details.authentication.mailedBy && (
                <DetailRow label={t('mailDetailsMailedBy')} mono>
                  {details.authentication.mailedBy}
                </DetailRow>
              )}
              {details.authentication.signedBy && (
                <DetailRow label={t('mailDetailsSignedBy')} mono>
                  {details.authentication.signedBy}
                </DetailRow>
              )}
              {details.authentication.reportedBy && (
                <DetailRow label={t('mailDetailsReportedBy')} mono>
                  {details.authentication.reportedBy}
                </DetailRow>
              )}
              {details.returnPath && (
                <DetailRow label={t('mailDetailsReturnPath')} mono>
                  {details.returnPath}
                </DetailRow>
              )}
              {details.deliveredTo.length > 0 && (
                <DetailRow label={t('mailDetailsDeliveredTo')} mono>
                  {details.deliveredTo.join(' · ')}
                </DetailRow>
              )}
            </dl>
            {details.received.length > 0 && (
              <details className="message-details__technical-disclosure">
                <summary>{t('mailDetailsReceivedPath', { n: details.received.length })}</summary>
                <ol>
                  {details.received.map((hop, index) => (
                    <li key={`${hop}-${index}`} dir="ltr">
                      {hop}
                    </li>
                  ))}
                </ol>
              </details>
            )}
            {details.spamHeaders.length > 0 && (
              <details className="message-details__technical-disclosure">
                <summary>{t('mailDetailsSpamSignals')}</summary>
                <dl>
                  {details.spamHeaders.map((header, index) => (
                    <DetailRow label={header.name} mono key={`${header.name}-${index}`}>
                      {header.value}
                    </DetailRow>
                  ))}
                </dl>
              </details>
            )}
            {details.rawHeaders && (
              <details className="message-details__raw">
                <summary>{t('mailDetailsRaw')}</summary>
                {details.rawHeadersTruncated && (
                  <div className="message-details__raw-note">{t('mailDetailsRawTruncated')}</div>
                )}
                <pre dir="ltr">{details.rawHeaders}</pre>
              </details>
            )}
          </>
        ) : (
          <div className="message-details__unavailable">{t('mailDetailsUnavailable')}</div>
        )}
      </section>
    </div>
  )
}
