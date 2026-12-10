import type { IpcHandlers } from '@shared/ipc-contract'
import type { calendarInvokeContract } from '@shared/ipc/calendar'
import {
  addAccount as addCalendarAccount,
  discover as discoverCalendarAccount,
  removeAccount as removeCalendarAccount,
  suggestFromMailAccount,
  testAccount as testCalendarAccount,
  updateAccountName as renameCalendarAccount,
  updateAccountPassword as updateCalendarPassword
} from '../../calendar/accounts'
import { defaultEditContext } from '../../calendar/edit'
import {
  acceptEventSuggestion,
  dismissEventSuggestion,
  listEventSuggestions,
  markEventSuggestionEditing
} from '../../calendar/event-suggestions'
import { queryFreeBusy, selfBusy } from '../../calendar/freebusy'
import {
  getInvitationsForMessage,
  removeCancelledEvent,
  respondToInvitation,
  schedulingInfo
} from '../../calendar/invitations'
import {
  createEvent as createCalendarEvent,
  deleteEvent as deleteCalendarEvent,
  getEvent as getCalendarEvent,
  listAccounts as listCalendarAccounts,
  listCalendars,
  listEvents as listCalendarEvents,
  setCalendarColor,
  setCalendarVisible,
  updateEvent as updateCalendarEvent
} from '../../calendar/service'
import { calendarSync } from '../../calendar/sync'
import { getDb } from '../../db'
import { ensureStartupStage } from '../../startup/stages'

export type CalendarHandlers = Pick<IpcHandlers, keyof typeof calendarInvokeContract>

export const calendarHandlers: CalendarHandlers = {
  'calendar:accounts:list': () => ({ accounts: listCalendarAccounts() }),

  'calendar:accounts:suggest': ({ mailAccountId }) =>
    suggestFromMailAccount(getDb(), mailAccountId),

  'calendar:accounts:discover': async (input) => {
    const found = await discoverCalendarAccount(getDb(), input)
    return {
      serverUrl: found.serverUrl,
      autoSchedule: found.autoSchedule,
      calendars: found.calendars.map((c) => ({
        displayName: c.displayName ?? 'Kalender',
        color: c.color,
        readOnly: c.readOnly,
        components: c.components
      }))
    }
  },

  'calendar:accounts:add': async (input) => addCalendarAccount(getDb(), input),

  'calendar:accounts:update': ({ accountId, name }) => {
    renameCalendarAccount(getDb(), accountId, name)
    return { ok: true }
  },

  'calendar:accounts:updatePassword': async ({ accountId, password }) => {
    await updateCalendarPassword(getDb(), accountId, password)
    return { ok: true }
  },

  'calendar:accounts:remove': ({ accountId }) => {
    removeCalendarAccount(getDb(), accountId)
    return { ok: true }
  },

  'calendar:accounts:test': async ({ accountId }) => testCalendarAccount(getDb(), accountId),

  'calendar:list': ({ accountId }) => ({ calendars: listCalendars(accountId) }),

  'calendar:setVisible': ({ calendarId, visible }) => {
    setCalendarVisible(calendarId, visible)
    return { ok: true }
  },

  'calendar:setColor': ({ calendarId, color }) => {
    setCalendarColor(calendarId, color)
    return { ok: true }
  },

  'calendar:events:list': (input) => ({ events: listCalendarEvents(input) }),

  'calendar:events:get': ({ objectId, recurrenceId }) => ({
    event: getCalendarEvent(objectId, recurrenceId)
  }),

  'calendar:events:create': ({ event, notifyAttendees }) =>
    createCalendarEvent(event, getDb(), undefined, { notifyAttendees }),

  'calendar:events:update': ({ objectId, scope, recurrenceId, patch, notifyAttendees }) =>
    updateCalendarEvent(objectId, scope, recurrenceId, patch, getDb(), undefined, {
      notifyAttendees
    }),

  'calendar:events:delete': ({ objectId, scope, recurrenceId, notifyAttendees }) => {
    deleteCalendarEvent(objectId, scope, recurrenceId, getDb(), undefined, { notifyAttendees })
    return { ok: true }
  },

  'calendar:invitations:get': ({ messageId }) => ({
    invitations: getInvitationsForMessage(getDb(), messageId)
  }),

  'calendar:eventSuggestions:get': ({ messageId }) => ({
    suggestions: listEventSuggestions(getDb(), messageId)
  }),

  'calendar:eventSuggestions:accept': ({ id }) => acceptEventSuggestion(getDb(), id),

  'calendar:eventSuggestions:dismiss': ({ id }) => {
    dismissEventSuggestion(getDb(), id)
    return { ok: true }
  },

  'calendar:eventSuggestions:edit': ({ id }) => {
    markEventSuggestionEditing(getDb(), id)
    return { ok: true }
  },

  'calendar:invitations:respond': (input) => respondToInvitation(getDb(), input),

  'calendar:invitations:removeCancelled': ({ invitationId }) => {
    removeCancelledEvent(getDb(), invitationId, defaultEditContext())
    return { ok: true }
  },

  'calendar:freebusy': async (input) => ({ results: await queryFreeBusy(input) }),

  'calendar:freebusy:self': (input) => ({ busy: selfBusy(input) }),

  'calendar:scheduling:info': (input) => schedulingInfo(getDb(), input),

  'calendar:refresh': ({ accountId }) => {
    // User-invoked: never wait for the startup inbox signal.
    ensureStartupStage('calendar')
    calendarSync.refresh(accountId)
    return { ok: true }
  }
}
