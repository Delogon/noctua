import type { IpcHandlers } from '@shared/ipc-contract'
import type { accountsInvokeContract } from '@shared/ipc/accounts'
import {
  addGoogleAccount,
  addMicrosoftAccount,
  addPasswordAccount,
  cancelOAuthLogin,
  listAccountSummaries,
  reauthorizeAccount,
  removeAccount,
  updateAccount,
  updateAccountPassword
} from '../../accounts/service'
import { getDb } from '../../db'

export type AccountsHandlers = Pick<IpcHandlers, keyof typeof accountsInvokeContract>

export const accountsHandlers: AccountsHandlers = {
  'accounts:add': (input) => addPasswordAccount(getDb(), input),
  'accounts:addMicrosoft': (input) => addMicrosoftAccount(getDb(), input),
  'accounts:addGoogle': (input) => addGoogleAccount(getDb(), input),
  'accounts:list': () => ({ accounts: listAccountSummaries(getDb()) }),
  'accounts:update': (input) => updateAccount(getDb(), input),
  'accounts:updatePassword': ({ accountId, password }) =>
    updateAccountPassword(getDb(), accountId, password),
  'accounts:reauthorize': ({ accountId }) => reauthorizeAccount(getDb(), accountId),
  'accounts:remove': ({ accountId }) => removeAccount(getDb(), accountId),
  'accounts:cancelOAuth': ({ provider }) => cancelOAuthLogin(provider)
}
