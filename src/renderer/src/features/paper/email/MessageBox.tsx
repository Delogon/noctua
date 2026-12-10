import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { MessageDetail } from '@shared/types'
import { invoke } from '@renderer/lib/ipc'
import { useT } from '@renderer/lib/i18n'
import { MailFrame } from '@renderer/components/MailFrame'
import { splitHtmlQuote, splitTextQuote } from '@renderer/lib/quotes'
import { MessageAttachments } from '@renderer/features/paper/MessageAttachments'
import { InvitationCards } from '@renderer/features/paper/InvitationCard'
import { MailSecurityBanner } from '@renderer/features/paper/MailSecurityBanner'
import { EncryptionStatus } from '@renderer/features/paper/EncryptionStatus'
import { EventSuggestionCards } from '@renderer/features/paper/EventSuggestionCard'
import { MessageHeaderDetailsPanel } from './MessageHeaderDetailsPanel'

/** MailFrame with cid inline images (lazy) and real image unblocking. */
function InlineMailFrame({
  message,
  html
}: {
  message: MessageDetail
  html: string
}): React.JSX.Element {
  const needsCid = html.includes('cid:')
  const inline = useQuery({
    queryKey: ['inlineImages', message.id],
    queryFn: () => invoke('messages:inlineImages', { messageId: message.id }),
    enabled: needsCid,
    staleTime: Infinity
  })
  return (
    <MailFrame
      html={html}
      fromAddr={message.fromAddr}
      inlineImages={inline.data?.images ?? {}}
      remoteImagesAllowed={message.remoteImagesAllowed}
    />
  )
}

/**
 * Curved arrow between message boxes: points upward (the newer message is
 * above) and carries the time gap.
 */
export function ReplyArrow({ gapLabel }: { gapLabel: string }): React.JSX.Element {
  return (
    <div className="flex items-center gap-2" style={{ padding: '2px 0 2px 26px' }}>
      <svg width="26" height="30" viewBox="0 0 26 30" fill="none" aria-hidden="true">
        <path
          d="M19 29 C 19 16, 15 8, 4 5"
          stroke="var(--muted)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <path
          d="M10.5 2.5 L 3.5 4.6 L 7 10.4"
          stroke="var(--muted)"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </svg>
      <span
        style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)', letterSpacing: 0 }}
      >
        {gapLabel}
      </span>
    </div>
  )
}

/** One message as its own box: meta header, content, collapsible quote. */
export function MessageBox({
  message,
  meta,
  latest
}: {
  message: MessageDetail
  meta: string
  latest: boolean
}): React.JSX.Element {
  const t = useT()
  const [showQuote, setShowQuote] = useState(false)
  const [showDetails, setShowDetails] = useState(false)
  const details = useQuery({
    queryKey: ['messageDetails', message.id],
    queryFn: () => invoke('messages:details', { messageId: message.id }),
    enabled: showDetails,
    staleTime: (query) => (query.state.data?.technicalAvailable ? Infinity : 30_000),
    retry: false
  })
  const parts = message.bodyHtml
    ? splitHtmlQuote(message.bodyHtml)
    : splitTextQuote(message.bodyText ?? '')
  const hasQuote = parts.quoted !== null

  return (
    <div
      className="message-box"
      style={{
        background: latest ? 'var(--sheet)' : 'var(--card-tint)',
        border: `1px solid ${latest ? 'var(--ink)' : 'var(--hairline)'}`,
        boxShadow: latest ? '3px 3px 0 rgba(23,21,15,.08)' : 'none'
      }}
    >
      <button
        type="button"
        className="message-header-toggle"
        data-latest={latest}
        aria-expanded={showDetails}
        aria-controls={`message-details-${message.id}`}
        onClick={() => setShowDetails((open) => !open)}
      >
        <span className="message-header-toggle__summary">{meta}</span>
        <span className="message-header-toggle__action">
          {showDetails ? t('mailDetailsHide') : t('mailDetailsShow')}
          <svg width="10" height="7" viewBox="0 0 10 7" aria-hidden="true">
            <path d="M1 1.5 5 5.5 9 1.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
          </svg>
        </span>
      </button>
      <div id={`message-details-${message.id}`} hidden={!showDetails}>
        {showDetails && (
          <MessageHeaderDetailsPanel
            message={message}
            details={details.data}
            loading={details.isLoading}
          />
        )}
      </div>
      <div style={{ padding: '4px 14px 12px' }}>
        <EncryptionStatus security={message.security} />
        <MailSecurityBanner messageId={message.id} />
        <InvitationCards messageId={message.id} />
        <EventSuggestionCards messageId={message.id} />
        {message.bodyHtml ? (
          <InlineMailFrame message={message} html={parts.visible} />
        ) : (
          (parts.visible || '').split('\n\n').map((para, i) => (
            <div
              key={i}
              style={{
                font: '400 var(--fs-base)/1.7 var(--serif)',
                color: 'var(--body-text)',
                marginTop: 10
              }}
            >
              {para}
            </div>
          ))
        )}
        <MessageAttachments
          attachments={message.attachments}
          hasAttachments={message.hasAttachments}
          bodyState={message.bodyState}
        />
        {hasQuote && (
          <div style={{ marginTop: 10 }}>
            <button
              type="button"
              onClick={() => setShowQuote((v) => !v)}
              className="text-btn"
              style={{ borderBottom: '1px solid var(--hairline)' }}
            >
              ↳ {showQuote ? t('quoteHide') : t('quoteShow')}
            </button>
            {showQuote &&
              (message.bodyHtml ? (
                <div style={{ marginTop: 8, opacity: 0.75 }}>
                  <InlineMailFrame message={message} html={parts.quoted!} />
                </div>
              ) : (
                <pre
                  style={{
                    margin: '8px 0 0',
                    whiteSpace: 'pre-wrap',
                    font: '400 var(--fs-sm)/1.6 var(--serif)',
                    color: 'var(--muted)'
                  }}
                >
                  {parts.quoted}
                </pre>
              ))}
          </div>
        )}
      </div>
    </div>
  )
}
