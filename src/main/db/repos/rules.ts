import type Database from 'better-sqlite3-multiple-ciphers'
import { aiConditionOf, ruleJsonSchema, ruleNeedsAi } from '../../ai/rules'

export interface ListedRule {
  id: number
  name: string
  description: string | null
  enabled: boolean
  hits: number
  aiCondition: string | null
}

export function saveRule(
  db: Database.Database,
  input: { name: string; description: string | null; sourceText: string; ruleJson: string }
): { id: number } {
  const rule = ruleJsonSchema.parse(JSON.parse(input.ruleJson))
  const result = db
    .prepare(
      `INSERT INTO rules (name, description, source_text, rule_json, needs_ai, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`
    )
    .run(
      input.name,
      input.description,
      input.sourceText,
      JSON.stringify(rule),
      ruleNeedsAi(rule) ? 1 : 0,
      Date.now()
    )
  return { id: Number(result.lastInsertRowid) }
}

export function listRules(db: Database.Database): ListedRule[] {
  const rows = db
    .prepare('SELECT id, name, description, enabled, hits, rule_json FROM rules ORDER BY id DESC')
    .all() as Array<{
    id: number
    name: string
    description: string | null
    enabled: number
    hits: number
    rule_json: string
  }>
  return rows.map(({ rule_json, ...r }) => ({
    ...r,
    enabled: r.enabled === 1,
    aiCondition: aiConditionOf(rule_json)
  }))
}

export function toggleRule(db: Database.Database, id: number, enabled: boolean): void {
  db.prepare('UPDATE rules SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id)
}

export function deleteRule(db: Database.Database, id: number): void {
  db.prepare('DELETE FROM rules WHERE id = ?').run(id)
}
