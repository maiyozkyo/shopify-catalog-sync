import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Operation } from './operations.ts';
import type { Plan } from './types.ts';

export interface RunRecord {
  id: string;
  startedAt: string;
  finishedAt: string;
  mode: 'dry-run' | 'apply';
  bulk: boolean;
  feedName: string;
  retryOf?: string;
  status: 'planned' | 'success' | 'partial' | 'failed' | 'nothing-to-do';
  plan: Plan;
  operations: Omit<Operation, 'query' | 'variables'>[];
  stats: { requests: number; throttled: number; waitedMs: number };
  note?: string;
}

export class HistoryStore {
  private path: string;
  constructor(path: string) { this.path = path; }
  list(): RunRecord[] {
    if (!existsSync(this.path)) return [];
    return JSON.parse(readFileSync(this.path, 'utf8')) as RunRecord[];
  }
  get(id: string) { return this.list().find((r) => r.id === id); }
  nextId(): string {
    const nums = this.list().map((r) => Number(r.id.replace('run-', ''))).filter(Number.isFinite);
    return `run-${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(3, '0')}`;
  }
  add(r: RunRecord) {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify([...this.list(), r], null, 1));
  }
  clear() { if (existsSync(this.path)) writeFileSync(this.path, '[]'); }
}
