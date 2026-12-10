import { isLocalOnly } from '../privacy'
import { getSecret } from '../auth/secrets'
import { getClient, getProfile, profileSecretKey } from './providers/registry'
import { getOllamaModelCaps, isDecisionCapable, isDecisionOnly } from './providers/ollama-caps'
import { decide, scoreOf, noulOf, type Questions } from './providers/systemone'
import type { AiProfile, ModelInfo } from './providers/types'

/**
 * Model list of a profile for the pickers. 'chat' (default) excludes pure
 * decision models – they would only produce errors in chat. 'decision'
 * returns only models with the `decision` capability (Ollama only;
 * other servers yield an empty list, free text remains possible).
 */
export async function listProfileModels(
  profile: AiProfile,
  kind: 'chat' | 'decision'
): Promise<ModelInfo[]> {
  const apiKey = getSecret(profileSecretKey(profile))
  if (kind === 'decision') {
    if (profile.preset === 'openrouter') return []
    const caps = await getOllamaModelCaps(profile.baseUrl, { apiKey })
    return caps
      .filter((m) => isDecisionCapable(m.capabilities))
      .map((m) => ({ id: m.name, promptPerM: 0, completionPerM: 0, context: 0, audioIn: false }))
      .sort((a, b) => a.id.localeCompare(b.id))
  }
  const models = await getClient(profile).listModels()
  // Query capabilities only for local profiles – no extra request to external hosts
  if (profile.preset === 'openrouter' || !profile.isLocal) return models
  const caps = await getOllamaModelCaps(profile.baseUrl, { apiKey })
  return excludeDecisionOnly(models, caps)
}

/** Remove pure decision models from a chat model list. */
export function excludeDecisionOnly(
  models: ModelInfo[],
  caps: Array<{ name: string; capabilities: string[] | null }>
): ModelInfo[] {
  const blocked = new Set(caps.filter((m) => isDecisionOnly(m.capabilities)).map((m) => m.name))
  return models.filter((m) => !blocked.has(m.id))
}

export interface DecisionTestResult {
  ok: boolean
  latencyMs: number
  detail: string | null
  answers: Array<{ name: string; text: string }>
}

const TEST_QUESTIONS: Questions = {
  invoice: {
    type: 'noul',
    instructions: 'Is this an invoice?',
    criteria: { false: 'Not an invoice', true: 'An invoice' }
  },
  urgency: {
    type: 'score',
    instructions: 'How urgent is this email?',
    criteria: ['Routine: no hurry', 'Soon: deadline approaching', 'Immediate: deadline expiring']
  }
}
const TEST_STATE =
  'Subject: Invoice no. 4711\n\nHello, please find attached the invoice for 120 euros. Please transfer the amount by Friday.'

/** Function test: two mini questions. Like runModelTest, only against local profiles under Local only. */
export async function runDecisionTest(
  profileId: string,
  model: string
): Promise<DecisionTestResult> {
  const fail = (detail: string, latencyMs = 0): DecisionTestResult => ({
    ok: false,
    latencyMs,
    detail,
    answers: []
  })
  const profile = getProfile(profileId)
  if (!profile) return fail('Anbieter nicht gefunden')
  if (profile.preset === 'openrouter') {
    return fail('Entscheidungsmodelle laufen nur auf lokalen Ollama-Servern')
  }
  if (isLocalOnly() && !profile.isLocal) {
    return fail('„Nur lokal“ ist aktiv – externe Anbieter werden nicht angefragt')
  }
  const started = Date.now()
  try {
    const result = await decide({
      baseUrl: profile.baseUrl,
      apiKey: getSecret(profileSecretKey(profile)),
      model,
      isLocal: profile.isLocal,
      state: TEST_STATE,
      questions: TEST_QUESTIONS,
      timeoutMs: 90_000
    })
    const score = scoreOf(result.answers, 'urgency')
    return {
      ok: true,
      latencyMs: Date.now() - started,
      detail: null,
      answers: [
        { name: 'invoice', text: `${Math.round(noulOf(result.answers, 'invoice') * 100)} %` },
        { name: 'urgency', text: score ? `${score.score.toFixed(2)} / 2` : '–' }
      ]
    }
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error), Date.now() - started)
  }
}
