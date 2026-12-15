import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, resolve } from 'node:path';

// The typecheck gate compiles both projects. Compile the app a second time
// only when stripping generated Expo declarations changes its input files.
const root = resolve(import.meta.dirname, '..');
mkdirSync(join(root, '.expo'), { recursive: true });
const directory = mkdtempSync(join(root, '.expo', 'clean-typecheck-'));
const require = createRequire(import.meta.url);
try {
  const ts = require('typescript');
  const config = join(directory, 'tsconfig.json');
  writeFileSync(config, JSON.stringify({
    extends: join(root, 'tsconfig.json'),
    exclude: ['node_modules', '.expo', '.artifacts', 'android', 'ios', 'server', 'expo-env.d.ts', '.azure-review-worktree', '.claude/worktrees', 'research_notes', '.scratch', 'dist', 'vendor'].map(name => join(root, name)),
  }));
  const app = join(root, 'tsconfig.json');
  const files = path => {
    const parsed = ts.getParsedCommandLineOfConfigFile(path, {}, {
      ...ts.sys, onUnRecoverableConfigFileDiagnostic: diagnostic => { throw new Error(String(diagnostic.messageText)); },
    });
    assert.deepEqual(parsed.errors.map(d => d.messageText), []);
    return parsed.fileNames.map(file => resolve(file)).sort();
  };
  const generatedTypes = join(root, '.expo', 'types');
  mkdirSync(generatedTypes, { recursive: true });
  const probe = join(generatedTypes, `${basename(directory)}.d.ts`);
  writeFileSync(probe, 'export {};\n', { flag: 'wx' });
  try {
    const normal = files(app), clean = files(config);
    assert.ok(normal.includes(probe), 'Normal app typecheck includes the generated Expo Router declarations');
    assert.ok(!clean.includes(probe), 'Clean-checkout typecheck excludes generated declarations');
    const withoutProbe = normal.filter(file => file !== probe);
    if (withoutProbe.length !== clean.length || withoutProbe.some((file, i) => file !== clean[i])) {
      execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '--noEmit', '--project', config], {
        cwd: root, stdio: 'inherit', timeout: 60_000, windowsHide: true,
      });
      console.log('App compiled without generated Expo declarations');
    } else {
      console.log('App typecheck already uses the clean-checkout inputs');
    }
    execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '--noEmit', '--project', join(root, 'tsconfig.server.json')], {
      cwd: root, stdio: 'inherit', timeout: 60_000, windowsHide: true,
    });
    console.log('Server typecheck passed');
  } finally { unlinkSync(probe); }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
