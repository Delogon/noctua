export function SheetShell({
  title,
  sub,
  children
}: {
  title: string
  sub: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="sheet-card min-w-0 flex-1 overflow-y-auto" style={{ padding: '24px 28px' }}>
      <div style={{ font: '500 var(--fs-xl) var(--serif)' }}>{title}</div>
      <div className="mmeta" style={{ marginTop: 5, letterSpacing: 0 }}>
        {sub}
      </div>
      {children}
    </div>
  )
}
