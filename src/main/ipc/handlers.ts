import type { IpcHandlers, PushFn } from '@shared/ipc-contract'
import { accountsHandlers } from './domains/accounts'
import { createAiHandlers } from './domains/ai'
import { calendarHandlers } from './domains/calendar'
import { createMailHandlers } from './domains/mail'
import { securityHandlers } from './domains/security'
import { systemHandlers } from './domains/system'

let pushFn: PushFn = () => {}

/** Set by bootstrap — handlers that stream push through it. */
export function setHandlerPush(fn: PushFn): void {
  pushFn = fn
}

export const handlers: IpcHandlers = {
  ...systemHandlers,
  ...accountsHandlers,
  ...calendarHandlers,
  ...createMailHandlers(() => pushFn),
  ...createAiHandlers(() => pushFn),
  ...securityHandlers
}
