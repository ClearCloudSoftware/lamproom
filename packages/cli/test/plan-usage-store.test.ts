import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.ts';
import { readPlanWindows, savePlanWindows } from '../src/plan-usage-store.ts';

const db = () => openDb(join(realpathSync(mkdtempSync(join(tmpdir(), 'lr-plan-'))), 'lamproom.db'));
const FIVE = { id: 'five_hour', usedPct: 8, resetsAt: '2026-12-18T15:00:00.000Z' };

test('one row per agent and window; the newer seenAt wins, an older write never overwrites', () => {
  const d = db();
  savePlanWindows(d, 'claude-code', [FIVE, { id: 'model:Opus', usedPct: 3, resetsAt: null, label: 'Opus' }], 'probe', '2026-12-18T10:00:00.000Z');
  savePlanWindows(d, 'claude-code', [{ ...FIVE, usedPct: 20 }], 'run', '2026-12-18T10:05:00.000Z');
  savePlanWindows(d, 'claude-code', [{ ...FIVE, usedPct: 1 }], 'probe', '2026-12-18T09:00:00.000Z'); // out of order
  savePlanWindows(d, 'codex', [FIVE], 'probe', '2026-12-18T10:00:00.000Z'); // another agent keeps its own row
  const rows = readPlanWindows(d).sort((a, b) => (a.agent + a.id).localeCompare(b.agent + b.id));
  assert.deepEqual(rows, [
    { agent: 'claude-code', id: 'five_hour', usedPct: 20, resetsAt: FIVE.resetsAt, label: null, source: 'run', seenAt: '2026-12-18T10:05:00.000Z' },
    { agent: 'claude-code', id: 'model:Opus', usedPct: 3, resetsAt: null, label: 'Opus', source: 'probe', seenAt: '2026-12-18T10:00:00.000Z' },
    { agent: 'codex', id: 'five_hour', usedPct: 8, resetsAt: FIVE.resetsAt, label: null, source: 'probe', seenAt: '2026-12-18T10:00:00.000Z' },
  ]);
});

test('a write with the same seenAt replaces the stored row', () => {
  const d = db();
  savePlanWindows(d, 'claude-code', [FIVE], 'probe', '2026-12-18T10:00:00.000Z');
  savePlanWindows(d, 'claude-code', [{ ...FIVE, usedPct: 9 }], 'run', '2026-12-18T10:00:00.000Z');
  assert.deepEqual(readPlanWindows(d).map((r) => [r.usedPct, r.source]), [[9, 'run']]);
});
