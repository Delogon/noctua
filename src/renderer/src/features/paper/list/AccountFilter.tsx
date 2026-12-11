import { useEffect, useId, useRef, useState } from 'react'
import type { AccountSummary } from '@shared/types'
import { useT } from '@renderer/lib/i18n'
import { accountFilterForHotkey, accountHotkeyForIndex } from '@renderer/keyboard/account-hotkeys'
import { usePopoverPlacement } from '@renderer/lib/popover-placement'

function AccountFilterMark({
  accounts,
  account
}: {
  accounts: AccountSummary[]
  account?: AccountSummary
}): React.JSX.Element {
  if (account) {
    return (
      <span
        className="account-filter-swatch"
        style={{ background: account.color }}
        aria-hidden="true"
      />
    )
  }

  return (
    <span className="account-filter-stack" aria-hidden="true">
      {(accounts.length > 0 ? accounts.slice(0, 3) : [null]).map((item, index) => (
        <span
          key={item?.id ?? 'empty'}
          style={{ background: item?.color ?? 'var(--hairline)' }}
          data-position={index}
        />
      ))}
    </span>
  )
}

export function AccountFilter({
  accounts,
  loading,
  filter,
  onChange
}: {
  accounts: AccountSummary[]
  loading: boolean
  filter: number | null
  onChange: (accountId: number | null) => void
}): React.JSX.Element {
  const t = useT()
  const menuId = useId()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = usePopoverPlacement(open)
  const activeAccount = accounts.find((account) => account.id === filter)
  const displayAccount = activeAccount ?? (accounts.length === 1 ? accounts[0] : undefined)
  const activeLabel = loading
    ? t('mailboxFilterLoading')
    : accounts.length === 0
      ? t('mailboxFilterNone')
      : (displayAccount?.accountName ?? t('mailboxFilterAll'))
  const selectable = !loading && accounts.length > 1

  useEffect(() => {
    if (loading || filter === null) return
    if (accounts.length <= 1 || !activeAccount) onChange(null)
  }, [accounts.length, activeAccount, filter, loading, onChange])

  useEffect(() => {
    if (!open) return

    const closeOutside = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    requestAnimationFrame(() => {
      rootRef.current
        ?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]')
        ?.focus()
    })
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  const select = (accountId: number | null): void => {
    onChange(accountId)
    setOpen(false)
    requestAnimationFrame(() => triggerRef.current?.focus())
  }

  const moveWithinMenu = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const accountFilter =
      !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.repeat
        ? accountFilterForHotkey(
            event.key,
            accounts.map((account) => account.id)
          )
        : undefined
    if (accountFilter !== undefined) {
      event.preventDefault()
      event.stopPropagation()
      if (accountFilter === filter) {
        setOpen(false)
        requestAnimationFrame(() => triggerRef.current?.focus())
      } else {
        select(accountFilter)
      }
      return
    }

    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const options = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]')
    )
    const current = options.indexOf(document.activeElement as HTMLElement)
    const direction = event.key === 'ArrowDown' ? 1 : -1
    options[(current + direction + options.length) % options.length]?.focus()
  }

  return (
    <div className="account-filter-row list-filter-row">
      <div ref={rootRef} className="account-filter-control list-filter-control">
        <span className="list-filter-label">{t('mailboxFilterLabel')}</span>
        <span className="list-filter-value list-filter-value--marked" title={activeLabel}>
          <AccountFilterMark accounts={accounts} account={displayAccount} />
          {activeLabel}
        </span>
        <button
          ref={triggerRef}
          type="button"
          className="list-filter-trigger"
          data-open={open}
          data-active={filter !== null}
          disabled={!selectable}
          aria-haspopup="menu"
          aria-expanded={selectable && open}
          aria-controls={menuId}
          aria-label={t('mailboxFilterAria', { name: activeLabel })}
          onClick={() => setOpen((current) => !current)}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 3h12L9.5 8.1v3.6l-3 1.3V8.1L2 3Z" />
          </svg>
        </button>

        {open && selectable && (
          <div
            ref={popoverRef}
            popover="manual"
            id={menuId}
            className="account-filter-menu"
            role="menu"
            aria-label={t('mailboxFilterLabel')}
            onKeyDown={moveWithinMenu}
          >
            <button
              type="button"
              role="menuitemradio"
              aria-checked={filter === null}
              aria-keyshortcuts="0"
              className="account-filter-option"
              onClick={() => select(null)}
            >
              <AccountFilterMark accounts={accounts} />
              <span className="account-filter-option__copy">
                <strong>{t('mailboxFilterAll')}</strong>
                <small>{t('mailboxFilterCount', { n: accounts.length })}</small>
              </span>
              <span className="account-filter-option__meta" aria-hidden="true">
                <kbd className="account-filter-hotkey">0</kbd>
                <span className="account-filter-check">{filter === null ? '✓' : ''}</span>
              </span>
            </button>
            {accounts.map((account, index) => {
              const hotkey = accountHotkeyForIndex(index)
              return (
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={filter === account.id}
                  aria-keyshortcuts={hotkey ?? undefined}
                  className="account-filter-option"
                  key={account.id}
                  onClick={() => select(account.id)}
                >
                  <AccountFilterMark accounts={accounts} account={account} />
                  <span className="account-filter-option__copy">
                    <strong>{account.accountName}</strong>
                    <small>{account.email}</small>
                  </span>
                  <span className="account-filter-option__meta" aria-hidden="true">
                    {hotkey && <kbd className="account-filter-hotkey">{hotkey}</kbd>}
                    <span className="account-filter-check">{filter === account.id ? '✓' : ''}</span>
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
