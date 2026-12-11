import { UserError } from '@shared/errors'
import type { InvokeOutput, IpcHandlers, PushFn } from '@shared/ipc-contract'
import type { aiInvokeContract } from '@shared/ipc/ai'
import { appleFmStatus } from '../../ai/apple-fm'
import { startChat } from '../../ai/chat'
import { listProfileModels, runDecisionTest } from '../../ai/decision-service'
import { detectLocalServers } from '../../ai/detect-local'
import { startDraftNew, startDraftReply, stylePreview } from '../../ai/drafts'
import { embeddingIndexer, isEmbeddingModelCached } from '../../ai/embeddings'
import { runModelTest, testProfileConnection } from '../../ai/model-test'
import { OPENROUTER_DEFAULT_MODELS } from '../../ai/openrouter'
import {
  clearProfileKey,
  createProfile,
  deleteProfile,
  getProfile,
  getTaskModel,
  getTaskProfileId,
  listProfiles,
  setProfileKey,
  setTaskAssignment,
  taskBlockReason,
  updateProfile
} from '../../ai/providers/registry'
import type { AiTask } from '../../ai/providers/types'
import { aiQueue } from '../../ai/queue'
import { relearnStyle } from '../../ai/style'
import { transcribeAudio } from '../../ai/transcribe'
import { getDb } from '../../db'
import {
  deleteOwlConversation,
  getOwlConversation,
  listOwlConversations,
  saveOwlConversation
} from '../../db/repos/owl'
import { overrideThreadCategory } from '../../db/repos/threads'
import { isLocalOnly } from '../../privacy'

export type AiHandlers = Pick<IpcHandlers, keyof typeof aiInvokeContract>

export function createAiHandlers(getPush: () => PushFn): AiHandlers {
  return {
    'ai:overrideCategory': ({ threadKey, category }) => {
      overrideThreadCategory(getDb(), threadKey, category)
      return { ok: true }
    },

    'ai:profileModels': async ({ profileId, manual, kind }) => {
      const profile = getProfile(profileId)
      if (!profile) throw new UserError('Anbieter nicht gefunden')
      // Local only: never fetch external catalogs automatically
      if (isLocalOnly() && !profile.isLocal && !manual) return { models: [], skipped: true }
      return { models: await listProfileModels(profile, kind), skipped: false }
    },

    'ai:decisions:test': ({ profileId, model }) => runDecisionTest(profileId, model),

    'ai:detectLocal': () => detectLocalServers(),
    'ai:profiles:list': () => ({ profiles: listProfiles() }),
    'ai:profiles:create': (input) => ({ profile: createProfile(input) }),
    'ai:profiles:update': ({ id, ...patch }) => ({ profile: updateProfile(id, patch) }),
    'ai:profiles:delete': ({ id }) => {
      deleteProfile(id)
      return { ok: true }
    },
    'ai:profiles:setKey': ({ id, key }) => {
      setProfileKey(id, key)
      return { ok: true }
    },
    'ai:profiles:clearKey': ({ id }) => {
      clearProfileKey(id)
      return { ok: true }
    },
    'ai:profiles:test': ({ id }) => testProfileConnection(id),

    'ai:tasks:get': () => {
      const assignment = (task: AiTask): InvokeOutput<'ai:tasks:get'>['triage'] => {
        const profileId = getTaskProfileId(task)
        const profile = getProfile(profileId)
        return {
          profileId,
          model: profile ? (getTaskModel(task, profile) ?? '') : '',
          // Apple on-device (pseudo profile) counts as local and is never blocked
          blocked: profileId === 'apple' ? null : taskBlockReason(task)
        }
      }
      return {
        triage: assignment('triage'),
        draft: assignment('draft'),
        stt: assignment('stt'),
        decision: assignment('decision')
      }
    },
    'ai:tasks:set': ({ task, profileId, model }) => {
      setTaskAssignment(task, profileId, model)
      // A new assignment can release paused triage
      aiQueue.kick()
      return { ok: true }
    },

    'embeddings:status': () => {
      const status = embeddingIndexer.getStatus()
      return {
        state: status.model.state,
        cached: isEmbeddingModelCached(),
        error: status.model.error,
        eligible: status.eligible,
        indexed: status.indexed
      }
    },
    'embeddings:downloadModel': async () => {
      await embeddingIndexer.downloadModel()
      return { ok: true }
    },

    'ai:appleFm': async (input) => appleFmStatus(input?.force ?? false),

    'ai:testModel': ({ profileId, model }) => runModelTest(profileId, model),

    'ai:stylePreview': async ({ accountId }) => ({ text: await stylePreview(getDb(), accountId) }),

    'ai:transcribe': async ({ audioBase64, format }) => ({
      text: await transcribeAudio(getDb(), audioBase64, format)
    }),

    'ai:usage': () => {
      const db = getDb()
      const triageProfile = getProfile(getTaskProfileId('triage', db), db)
      const draftProfile = getProfile(getTaskProfileId('draft', db), db)
      return {
        // "Can the AI work?" — drafts/chat are what matters to the user
        hasApiKey: taskBlockReason('draft') === null,
        // A reason instead of just yes/no: "Local only" is not a missing key
        draftBlock: taskBlockReason('draft'),
        openrouterKey: getProfile('openrouter', db)?.hasKey ?? false,
        triageModel:
          (triageProfile && getTaskModel('triage', triageProfile)) ??
          OPENROUTER_DEFAULT_MODELS.triage,
        draftModel:
          (draftProfile && getTaskModel('draft', draftProfile)) ?? OPENROUTER_DEFAULT_MODELS.draft
      }
    },

    'ai:draftReply': ({ threadKey, instruction, idea, reviseText }) =>
      startDraftReply(getDb(), getPush(), { threadKey, instruction, idea, reviseText }),

    'ai:draftNew': ({ accountId, to, subject, idea, instruction }) =>
      startDraftNew(getDb(), getPush(), { accountId, to, subject, idea, instruction }),

    'ai:chat': ({ question, history }) => startChat(getDb(), getPush(), { question, history }),

    'owl:list': () => ({ conversations: listOwlConversations(getDb()) }),

    'owl:get': ({ id }) => ({ conversation: getOwlConversation(getDb(), id) }),

    'owl:save': ({ id, title, messages }) => ({
      id: saveOwlConversation(getDb(), { id, title, messages })
    }),

    'owl:delete': ({ id }) => ({ ok: deleteOwlConversation(getDb(), id) }),

    'ai:refreshStyle': (input) => relearnStyle(getDb(), input?.accountId ?? null)
  }
}
