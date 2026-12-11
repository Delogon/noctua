import { z } from 'zod'
import {
  aiCategorySchema,
  owlConversationListItemSchema,
  owlConversationSchema,
  owlMessageSchema
} from '../types'

// --- AI provider profiles (phase 1.1) ----------------------------------------
const profileIdSchema = z.string().regex(/^[a-z0-9_-]{1,40}$/)

export const aiProfileSchema = z.object({
  id: profileIdSchema,
  name: z.string().max(60),
  baseUrl: z.string().max(500),
  apiStyle: z.enum(['chat', 'responses']),
  isLocal: z.boolean(),
  preset: z.enum(['openrouter', 'custom']),
  managed: z.boolean(),
  hasKey: z.boolean()
})

const profileFieldsSchema = z.object({
  name: z.string().trim().min(1).max(60),
  baseUrl: z.string().trim().min(1).max(500),
  apiStyle: z.enum(['chat', 'responses']),
  isLocal: z.boolean()
})

export const aiTaskSchema = z.enum(['triage', 'draft', 'stt', 'decision'])

const modelInfoSchema = z.object({
  id: z.string(),
  promptPerM: z.number(),
  completionPerM: z.number(),
  context: z.number(),
  audioIn: z.boolean().default(false)
})

const taskAssignmentSchema = z.object({
  /** Profile ID or 'apple' (on-device, triage only) */
  profileId: z.string().max(40),
  /** chosen model; empty = default (OpenRouter only) */
  model: z.string().max(200),
  /** Why the task isn't running right now — null if it is running */
  blocked: z.enum(['local-only', 'no-key', 'no-profile', 'no-model']).nullable()
})

export const aiInvokeContract = {
  'ai:overrideCategory': {
    input: z.object({ threadKey: z.string().max(512), category: aiCategorySchema.nullable() }),
    output: z.object({ ok: z.literal(true) })
  },
  'ai:testModel': {
    input: z.object({
      profileId: profileIdSchema,
      /** The profile's model ID, e.g. moonshotai/kimi-k2 or llama3.2:latest */
      model: z.string().trim().min(1).max(200)
    }),
    output: z.object({
      ok: z.boolean(),
      latencyMs: z.number(),
      costUsd: z.number().nullable(),
      detail: z.string().nullable(),
      /** Machine-readable reason behind `detail` (why the answer was unusable). */
      reason: z.enum([
        'ok',
        'truncated',
        'thinking-only',
        'empty',
        'no-json',
        'invalid-json',
        'invalid-fields',
        'request-failed'
      ]),
      /** Verbatim model answer (trimmed) so the failure can be debugged. */
      excerpt: z.string(),
      /** finish_reason of the last attempt (null if the server sent none). */
      finishReason: z.string().nullable(),
      /** Reasoning characters of the last attempt that are not part of the answer. */
      reasoningChars: z.number(),
      attempts: z.number(),
      /** What to do about the failure (null on success). */
      hint: z.string().nullable()
    })
  },
  // A profile's model list (OpenRouter: live catalog, otherwise GET /models).
  // Under Local only an external profile fetches it only on explicit request
  // (`manual`) — otherwise `skipped: true` and no network connection.
  'ai:profileModels': {
    // kind: 'chat' (default) excludes pure decision models (they answer chat with
    // errors); 'decision' returns only models with capability `decision` (Ollama /api/tags, /api/show)
    input: z.object({
      profileId: profileIdSchema,
      manual: z.boolean().default(false),
      kind: z.enum(['chat', 'decision']).default('chat')
    }),
    output: z.object({ models: z.array(modelInfoSchema), skipped: z.boolean() })
  },
  // Function test of a decision model: two mini questions, answers + latency
  'ai:decisions:test': {
    input: z.object({ profileId: profileIdSchema, model: z.string().trim().min(1).max(200) }),
    output: z.object({
      ok: z.boolean(),
      latencyMs: z.number(),
      detail: z.string().nullable(),
      answers: z.array(z.object({ name: z.string(), text: z.string() })).max(8)
    })
  },
  // Detect local AI servers (onboarding): main probes only hard-wired
  // loopback addresses (Ollama, LM Studio, llama.cpp, LocalAI/vLLM) — allowed even
  // under Local only, since a non-loopback host is never queried.
  'ai:detectLocal': {
    input: z.void(),
    output: z.object({
      found: z
        .array(
          z.object({
            kind: z.enum(['ollama', 'lmstudio', 'llamacpp', 'localai']),
            baseUrl: z.string().max(200),
            models: z.array(z.string().max(200)).max(200),
            /** Ollama only: models with capability `decision` (not included in `models`) */
            decisionModels: z.array(z.string().max(200)).max(50).default([])
          })
        )
        .max(8)
    })
  },
  'ai:profiles:list': {
    input: z.void(),
    output: z.object({ profiles: z.array(aiProfileSchema) })
  },
  'ai:profiles:create': {
    input: profileFieldsSchema,
    output: z.object({ profile: aiProfileSchema })
  },
  'ai:profiles:update': {
    input: profileFieldsSchema.partial().extend({ id: profileIdSchema }),
    output: z.object({ profile: aiProfileSchema })
  },
  'ai:profiles:delete': {
    input: z.object({ id: profileIdSchema }),
    output: z.object({ ok: z.literal(true) })
  },
  // Profile keys: write-only via a dedicated channel (not via secrets:set)
  'ai:profiles:setKey': {
    input: z.object({ id: profileIdSchema, key: z.string().trim().min(1).max(500) }),
    output: z.object({ ok: z.literal(true) })
  },
  'ai:profiles:clearKey': {
    input: z.object({ id: profileIdSchema }),
    output: z.object({ ok: z.literal(true) })
  },
  'ai:profiles:test': {
    input: z.object({ id: profileIdSchema }),
    output: z.object({
      ok: z.boolean(),
      latencyMs: z.number(),
      modelCount: z.number(),
      detail: z.string().nullable()
    })
  },
  'ai:tasks:get': {
    input: z.void(),
    output: z.object({
      triage: taskAssignmentSchema,
      draft: taskAssignmentSchema,
      stt: taskAssignmentSchema,
      decision: taskAssignmentSchema
    })
  },
  'ai:tasks:set': {
    input: z.object({
      task: aiTaskSchema,
      profileId: z.string().max(40),
      model: z.string().trim().max(200)
    }),
    output: z.object({ ok: z.literal(true) })
  },
  // Local search model (embeddings): status + explicit download
  'embeddings:status': {
    input: z.void(),
    output: z.object({
      state: z.enum(['not_loaded', 'loading', 'ready', 'error']),
      cached: z.boolean(),
      error: z.string().nullable(),
      eligible: z.number(),
      indexed: z.number()
    })
  },
  'embeddings:downloadModel': {
    input: z.void(),
    output: z.object({ ok: z.literal(true) })
  },
  // Availability of the on-device model (Apple Intelligence) for triage
  'ai:appleFm': {
    input: z.object({ force: z.boolean().default(false) }).optional(),
    output: z.object({
      state: z.enum([
        'available',
        'apple-intelligence-off',
        'model-not-ready',
        'device-unsupported',
        'helper-missing',
        'error'
      ]),
      detail: z.string().nullable()
    })
  },
  'ai:stylePreview': {
    input: z.object({ accountId: z.number().int() }),
    output: z.object({ text: z.string() })
  },
  'ai:transcribe': {
    input: z.object({
      // WAV (PCM16 mono), base64 — the renderer records and encodes
      audioBase64: z.string().max(20_000_000),
      format: z.enum(['wav', 'mp3'])
    }),
    output: z.object({ text: z.string() })
  },
  // Deliberately lean: the renderer only needs key status and active models
  // (no UI shows costs/job counters anymore).
  'ai:usage': {
    input: z.void(),
    output: z.object({
      hasApiKey: z.boolean(),
      draftBlock: z.enum(['local-only', 'no-key', 'no-profile', 'no-model']).nullable(),
      openrouterKey: z.boolean(),
      triageModel: z.string(),
      draftModel: z.string()
    })
  },
  'ai:draftReply': {
    input: z.object({
      threadKey: z.string().max(512),
      instruction: z.string().max(2000).optional(),
      idea: z.string().max(20_000).optional(),
      reviseText: z.string().max(20_000).optional()
    }),
    output: z.object({ draftId: z.string() })
  },
  'ai:draftNew': {
    input: z.object({
      accountId: z.number().int(),
      to: z.array(z.string().max(320)).max(50).default([]),
      subject: z.string().max(500).default(''),
      idea: z.string().min(1).max(20_000),
      instruction: z.string().max(2000).optional()
    }),
    output: z.object({ draftId: z.string() })
  },
  'ai:chat': {
    input: z.object({
      question: z.string().min(1).max(2000),
      history: z
        .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(6000) }))
        .max(12)
        .default([])
    }),
    output: z.object({ chatId: z.string() })
  },
  // Owl conversations (owl view): histories survive a restart.
  // Saved only after a complete answer — never empty questions.
  'owl:list': {
    input: z.void(),
    output: z.object({ conversations: z.array(owlConversationListItemSchema) })
  },
  'owl:get': {
    input: z.object({ id: z.number().int().positive() }),
    output: z.object({ conversation: owlConversationSchema.nullable() })
  },
  'owl:save': {
    input: z.object({
      id: z.number().int().positive().optional(),
      title: z.string().trim().min(1).max(500),
      messages: z.array(owlMessageSchema).min(1).max(60)
    }),
    output: z.object({ id: z.number() })
  },
  'owl:delete': {
    input: z.object({ id: z.number().int().positive() }),
    output: z.object({ ok: z.boolean() })
  },
  'ai:refreshStyle': {
    input: z.object({ accountId: z.number().int().optional() }).optional(),
    // reason: why nothing was learned — the drafting task's block reason
    // (whatever provider it uses) or no sent mails to learn from
    output: z.object({
      ok: z.boolean(),
      reason: z.enum(['local-only', 'no-key', 'no-profile', 'no-model', 'no-sent']).nullable()
    })
  }
} as const
