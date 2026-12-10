/** Toggle row of the settings sheets: switch + label, quiet note beside it. */
export function PrivacyToggle({
  on,
  onToggle,
  label,
  note
}: {
  on: boolean
  onToggle: () => void
  label: string
  note: string
}): React.JSX.Element {
  return (
    <div className="flex items-center gap-3" style={{ marginTop: 8 }}>
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={on}
        className="btn-bare flex items-center gap-1.5"
      >
        <span className="toggle-track" style={{ background: on ? 'var(--ink)' : 'transparent' }}>
          <span
            className="toggle-dot"
            style={{
              background: on ? 'var(--paper)' : 'var(--ink)',
              marginLeft: on ? 12 : 0
            }}
          />
        </span>
        <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--ink)' }}>{label}</span>
      </button>
      <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>{note}</span>
    </div>
  )
}
