// Loaded into every test file's process (`--import` in package.json's test scripts): the process gets a temp folder of
// its own, which is removed as it exits, so the temp folders tests make, and the processes they start, go with it.
// ponytail: one folder per test process instead of an after() in each of ~95 test files; a file run alone with
// `node --test <file>` still leaves its folders behind.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'lr-test-'));
for (const name of ['TMPDIR', 'TMP', 'TEMP']) process.env[name] = dir; // os.tmpdir() reads TMPDIR, and TEMP or TMP on Windows
process.on('exit', () => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // a process a test left running still holds a file in it (Windows); the next clean-up of the system's temp folder takes it
  }
});
