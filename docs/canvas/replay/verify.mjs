import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const work = mkdtempSync(join(tmpdir(), 'mitzvah-canvas-'));
const output = join(work, '.superdesign', 'tmp');

try {
  cpSync(new URL('./app/', import.meta.url), join(work, 'app'), { recursive: true });
  mkdirSync(output, { recursive: true });
  const script = fileURLToPath(new URL('./render-drafts.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [script], { cwd: work, stdio: 'inherit' });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error('The historical renderer failed.');

  const expected = [
    ['current-dashboard.html', '../reference/original-dashboard.html'],
    ['redesigned-dashboard.html', '../drafts/v3-clickable-dashboard.html'],
  ];
  for (const [file, archive] of expected) {
    const generated = readFileSync(join(output, file));
    if (!generated.equals(readFileSync(new URL(archive, import.meta.url)))) {
      throw new Error('Output differs from the archived file: ' + archive);
    }
    console.log(createHash('sha256').update(generated).digest('hex'), archive);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
