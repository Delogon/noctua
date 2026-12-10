import { useT } from '@renderer/lib/i18n'
import { CalendarAccountsSection } from './CalendarAccountsSection'
import { TasksSyncSection } from './TasksSyncSection'
import { SheetShell } from './SheetShell'

/** Settings › Calendars & contacts: CalDAV calendars, address books and task sync. */
export function CalendarsSheet(): React.JSX.Element {
  const t = useT()
  return (
    <SheetShell title={t('setCalendars')} sub={t('calendarsSheetSub')}>
      <CalendarAccountsSection />
      <TasksSyncSection />
    </SheetShell>
  )
}
