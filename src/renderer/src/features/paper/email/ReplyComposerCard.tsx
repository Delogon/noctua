import { forwardRef, useState } from 'react'
import type { AccountSummary } from '@shared/types'
import { useT } from '@renderer/lib/i18n'
import {
  MailComposerSurface,
  type MailComposerHandle
} from '@renderer/features/composer/MailComposerSurface'
import { EncryptionToggle } from '@renderer/features/composer/EncryptionToggle'
import { RecipientInput } from '@renderer/features/composer/RecipientInput'
import type { ReplyComposerController } from './useReplyComposer'

/**
 * Reply subject (audit A3): shows the subject the reply will carry and
 * becomes a field on click. Emptying it returns to the default.
 */
function ReplySubject({
  defaultSubject,
  value,
  onChange
}: {
  defaultSubject: string
  value: string | null
  onChange: (subject: string | null) => void
}): React.JSX.Element {
  const t = useT()
  const [editing, setEditing] = useState(false)
  const current = value ?? defaultSubject
  const edited = value !== null && value.trim() !== defaultSubject.trim()
  return (
    <div className="reply-subject">
      <span
        className="mlabel flex-none"
        style={{ fontSize: 'var(--fs-xs)', color: 'var(--muted)' }}
      >
        {t('replySubjectLabel')}
      </span>
      {editing ? (
        <input
          className="reply-subject__input"
          value={current}
          autoFocus
          aria-label={t('replySubjectLabel')}
          onChange={(event) => onChange(event.target.value)}
          onBlur={() => {
            setEditing(false)
            if (!current.trim()) onChange(null)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              ;(event.target as HTMLInputElement).blur()
            }
          }}
          spellCheck={false}
        />
      ) : (
        <button
          type="button"
          className="reply-subject__value"
          data-edited={edited}
          onClick={() => setEditing(true)}
          title={t('replySubjectEdit')}
        >
          {current}
        </button>
      )}
    </div>
  )
}

interface ReplyComposerCardProps {
  reply: ReplyComposerController
  account: AccountSummary | undefined
  toastNow: (message: string) => void
}

export const ReplyComposerCard = forwardRef<MailComposerHandle, ReplyComposerCardProps>(
  function ReplyComposerCard({ reply, account, toastNow }, forwardedRef): React.JSX.Element {
    const t = useT()
    const extraCount = reply.extraTo.length + reply.extraCc.length + reply.extraBcc.length

    return (
      <section
        className="reply-card"
        aria-label={reply.isReplyAll ? t('barReplyAll') : t('barReply')}
      >
        {reply.replyTarget && (
          <div style={{ margin: '0 2px 6px' }}>
            <div className="flex items-center gap-2.5" style={{ minWidth: 0 }}>
              <span
                className="mlabel flex-none"
                style={{ fontSize: 'var(--fs-xs)', color: 'var(--muted)' }}
              >
                {t('replyScopeLabel')}
              </span>
              <span className="reply-chips min-w-0 flex-1">
                {reply.replyToLive.length === 0 ? (
                  <span className="reply-chips__empty">{t('replyNoRecipient')}</span>
                ) : (
                  reply.replyToLive.map((address) => (
                    <span key={address} className="reply-chip" title={address}>
                      <span className="reply-chip__addr">{address}</span>
                      <button
                        type="button"
                        className="reply-chip__drop"
                        onClick={() => reply.dropRecipient(address)}
                        aria-label={t('replyDropRecipient', { addr: address })}
                        title={t('replyDropRecipient', { addr: address })}
                      >
                        ×
                      </button>
                    </span>
                  ))
                )}
              </span>
              {reply.droppedRecipients.length > 0 && (
                <button
                  type="button"
                  className="reply-extra-btn flex-none"
                  onClick={reply.restoreDroppedRecipients}
                  aria-label={t('replyRestoreRecipients')}
                  title={t('replyRestoreRecipients')}
                >
                  ↺
                </button>
              )}
              {reply.replyAllExtras.length > 0 && (
                <button
                  type="button"
                  className="reply-scope-toggle flex-none"
                  onClick={reply.isReplyAll ? reply.manualReply : reply.replyAllReply}
                  aria-pressed={reply.isReplyAll}
                  aria-label={t('replyAllToggleAria', { n: reply.replyAllExtras.length })}
                  title="⌘⇧A"
                >
                  <span className="reply-scope-toggle__label">
                    {t('replyAllToggle')}{' '}
                    <span className="reply-scope-toggle__count">
                      {t('replyAllPlus', { n: reply.replyAllExtras.length })}
                    </span>
                  </span>
                  <span className="reply-scope-toggle__track" aria-hidden="true">
                    <span className="reply-scope-toggle__knob" />
                  </span>
                  <span className="reply-scope-toggle__kbd" aria-hidden="true">
                    ⌘⇧A
                  </span>
                </button>
              )}
              <button
                type="button"
                className="reply-extra-btn flex-none"
                onClick={() => reply.setExtrasOpen((open) => !open)}
                aria-expanded={reply.extrasOpen}
                data-open={reply.extrasOpen}
                data-active={extraCount > 0}
                aria-label={t('replyExtraAria')}
                title={t('replyExtraAria')}
              >
                {extraCount > 0 ? t('replyAllPlus', { n: extraCount }) : '+'}
              </button>
            </div>
            {reply.isReplyAll && reply.replyCcLive.length > 0 && (
              <div className="flex items-baseline gap-2.5" style={{ marginTop: 5, minWidth: 0 }}>
                <span
                  className="mlabel flex-none"
                  style={{ fontSize: 'var(--fs-xs)', color: 'var(--ac)' }}
                >
                  CC
                </span>
                <span className="reply-chips min-w-0 flex-1">
                  {reply.replyCcLive.map((address) => (
                    <span key={address} className="reply-chip" title={address}>
                      <span className="reply-chip__addr">{address}</span>
                      <button
                        type="button"
                        className="reply-chip__drop"
                        onClick={() => reply.dropRecipient(address)}
                        aria-label={t('replyDropRecipient', { addr: address })}
                        title={t('replyDropRecipient', { addr: address })}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </span>
              </div>
            )}
            <ReplySubject
              defaultSubject={reply.replyTarget.subject}
              value={reply.compHere ? reply.comp.subject : null}
              onChange={reply.updateSubject}
            />
            {reply.extrasOpen && (
              <div style={{ marginTop: 6 }}>
                {(
                  [
                    {
                      field: 'to' as const,
                      label: t('replyExtraTo'),
                      chips: reply.extraTo,
                      set: reply.setExtraTo
                    },
                    {
                      field: 'cc' as const,
                      label: t('composeCc'),
                      chips: reply.extraCc,
                      set: reply.setExtraCc
                    },
                    {
                      field: 'bcc' as const,
                      label: t('composeBcc'),
                      chips: reply.extraBcc,
                      set: reply.setExtraBcc
                    }
                  ] as const
                ).map((entry, index) => (
                  <div
                    key={entry.label}
                    className="flex items-start gap-2.5"
                    style={{ padding: '4px 0', minWidth: 0 }}
                  >
                    <span
                      className="mlabel flex-none"
                      style={{
                        fontSize: 'var(--fs-xs)',
                        color: 'var(--muted)',
                        width: 34,
                        marginTop: 7
                      }}
                    >
                      {entry.label}
                    </span>
                    <div className="min-w-0 flex-1">
                      <RecipientInput
                        label=""
                        chips={entry.chips}
                        onChipsChange={entry.set}
                        onTextChange={(text) => reply.onExtraTextChange(entry.field, text)}
                        autoFocus={index === 0}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <MailComposerSurface
          ref={forwardedRef}
          variant="reply"
          document={reply.composerDocument}
          activity={reply.composerActivity}
          recordingSeconds={reply.compHere ? reply.comp.secs : 0}
          processingSeconds={reply.compHere ? reply.comp.processingSeconds : 0}
          audioBars={reply.bars}
          placeholder={t('composerReplyPlaceholder')}
          voiceTag={reply.voiceTag}
          signatureConfig={reply.signature.config}
          signatureText={reply.signature.text}
          resultKind={reply.compHere ? reply.comp.resultKind : null}
          error={reply.composerError}
          canSend={Boolean(
            reply.compHere &&
            reply.comp.text.trim() &&
            account &&
            reply.replyTarget &&
            reply.hasRecipient
          )}
          onDocumentChange={reply.updateDocument}
          onStartDictation={reply.startDictation}
          onStopDictation={reply.finishListening}
          onCancelTransient={reply.cancelTransient}
          onGenerate={reply.elaborate}
          onSend={() => reply.sendDraft()}
          attachments={reply.replyAttachments}
          onAddFiles={reply.addReplyFiles}
          onRemoveAttachment={reply.removeReplyAttachment}
          onRestoreOriginal={
            reply.compHere && reply.comp.resultKind ? reply.restoreOriginal : undefined
          }
          onDiscard={reply.discardDraft}
          onClose={reply.discardDraft}
          onErrorMessage={toastNow}
          sendRecipientCount={
            reply.isReplyAll && reply.replyTarget
              ? reply.replyToLive.length + reply.replyCcLive.length
              : null
          }
          onToggleReplyScope={
            reply.replyAllExtras.length > 0
              ? reply.isReplyAll
                ? reply.manualReply
                : reply.replyAllReply
              : undefined
          }
          securityControl={
            <EncryptionToggle
              accountId={account?.id ?? null}
              recipients={[
                ...reply.replyToLive,
                ...reply.replyCcLive,
                ...reply.extraTo,
                ...reply.extraCc,
                ...reply.extraBcc
              ]}
              encrypt={reply.replyEncrypt}
              onChange={reply.setEncryptChoice}
            />
          }
        />
      </section>
    )
  }
)
