import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { triageFor } from '../fixtures/world'

/**
 * OpenAI-compatible chat server that also answers Ollama's /api/tags, so it
 * can stand in for Ollama, LM Studio or a custom cloud endpoint. Records
 * every chat request; `reply` decides the answer per request. The default
 * answer is JSON when the request asks for JSON (triage, style, rules) and a
 * short fixed text otherwise, so a test can assert that a draft came from
 * the stub.
 */

export const STUB_TEXT = 'Thanks, this is a reply from the stub model.'
export const STUB_MODELS = ['stub-chat:8b', 'stub-small:3b']

export interface ChatRequest {
  path: string
  model: string
  json: boolean
  stream: boolean
  messages: Array<{ role: string; content: string }>
  auth: string | null
}

export type Reply = (req: ChatRequest) => string

/** A JSON object that satisfies the style, triage and rule parsers loosely. */
export const DEFAULT_JSON = JSON.stringify({
  languages: ['English'],
  formality: 'friendly, short sentences',
  greetings: ['Hi'],
  closings: ['Cheers'],
  style_notes: ['gets to the point'],
  category: 'personal',
  priority: 2,
  summary: 'Stub summary of the message.',
  needs_reply: false,
  actions: []
})

/** A triage request: the app asks the model to classify one mail. */
export function isTriage(r: ChatRequest): boolean {
  return r.messages.some((m) => m.role === 'system' && m.content.includes('triage classifier'))
}

/** Triage answers come from the world (e2e/fixtures/world.ts), everything else is canned. */
export const defaultReply: Reply = (r) => {
  if (isTriage(r)) {
    const prompt = r.messages.map((m) => m.content).join('\n')
    const answer = triageFor(prompt)
    if (answer) {
      return JSON.stringify({
        action_items: [],
        needs_reply: false,
        addressed_to_me: true,
        confidence: 0.9,
        ...answer
      })
    }
  }
  return r.json ? DEFAULT_JSON : STUB_TEXT
}

export class LlmStub {
  server!: Server
  port = 0
  requests: ChatRequest[] = []
  reply: Reply = defaultReply
  /** HTTP status for chat requests; set to e.g. 500 to test error handling. */
  failWith: number | null = null

  get baseUrl(): string {
    return `http://127.0.0.1:${this.port}/v1`
  }

  /** Port 0 picks a free port; 11434 makes it look like a running Ollama. */
  async start(port = 0): Promise<this> {
    this.server = createServer((req, res) => void this.handle(req, res))
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(port, '127.0.0.1', () => resolve())
    })
    this.port = (this.server.address() as AddressInfo).port
    return this
  }

  chats(): ChatRequest[] {
    return this.requests.filter((r) => r.path.endsWith('/chat/completions'))
  }

  /** Chat requests other than mail triage (drafts, style, questions). */
  writingChats(): ChatRequest[] {
    return this.chats().filter((r) => !isTriage(r))
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const raw = Buffer.concat(chunks).toString('utf8')
    const path = (req.url ?? '/').split('?')[0]
    const json = (status: number, body: unknown): void => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (req.method === 'GET' && path === '/v1/models') {
      return json(200, { object: 'list', data: STUB_MODELS.map((id) => ({ id, object: 'model' })) })
    }
    if (req.method === 'GET' && path === '/api/tags') {
      return json(200, {
        models: STUB_MODELS.map((name) => ({ name, capabilities: ['completion', 'tools'] }))
      })
    }
    if (req.method === 'POST' && path === '/api/show') {
      return json(200, { capabilities: ['completion'] })
    }
    if (req.method === 'POST' && path.endsWith('/chat/completions')) {
      let body: {
        model?: string
        stream?: boolean
        response_format?: { type?: string }
        messages?: Array<{ role: string; content: unknown }>
      }
      try {
        body = JSON.parse(raw)
      } catch {
        return json(400, { error: { message: 'bad json' } })
      }
      const messages = (body.messages ?? []).map((m) => ({
        role: m.role,
        content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content)
      }))
      const r: ChatRequest = {
        path,
        model: body.model ?? '',
        json:
          body.response_format?.type === 'json_object' ||
          /\bJSON\b/.test(messages.map((m) => m.content).join('\n')),
        stream: !!body.stream,
        messages,
        auth: req.headers.authorization ?? null
      }
      this.requests.push(r)
      if (this.failWith) return json(this.failWith, { error: { message: 'stub failure' } })
      const text = this.reply(r)
      const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
      if (!r.stream) {
        return json(200, {
          id: 'stub',
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: r.model,
          choices: [
            { index: 0, finish_reason: 'stop', message: { role: 'assistant', content: text } }
          ],
          usage
        })
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const send = (o: unknown): boolean => res.write(`data: ${JSON.stringify(o)}\n\n`)
      for (const piece of text.match(/.{1,16}/gs) ?? []) {
        send({
          id: 'stub',
          object: 'chat.completion.chunk',
          model: r.model,
          choices: [{ index: 0, delta: { content: piece }, finish_reason: null }]
        })
      }
      send({
        id: 'stub',
        object: 'chat.completion.chunk',
        model: r.model,
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage
      })
      res.end('data: [DONE]\n\n')
      return
    }
    json(404, { error: { message: `stub: no route for ${req.method} ${path}` } })
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections()
    await new Promise<void>((r) => this.server.close(() => r()))
  }
}
