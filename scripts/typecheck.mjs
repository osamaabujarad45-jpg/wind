import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const expoRoot = dirname(require.resolve('expo/package.json'));
const expoCliRoot = dirname(require.resolve('@expo/cli/package.json', { paths: [expoRoot] }));
const typedRoutesGeneratorPath = require.resolve('@expo/router-server/build/typed-routes/generate', { paths: [expoCliRoot] });
const typesDirectory = join(root, '.expo', 'types');
const routerDirectory = join(root, 'src', 'app');

process.env.EXPO_ROUTER_APP_ROOT = routerDirectory;
mkdirSync(typesDirectory, { recursive: true });
const { requireContext } = require('expo-router/internal/testing');
const { EXPO_ROUTER_CTX_IGNORE } = require('expo-router/_ctx-shared');
const { getTypedRoutesDeclarationFile } = require(typedRoutesGeneratorPath);
const context = requireContext(routerDirectory, true, EXPO_ROUTER_CTX_IGNORE);
const declaration = getTypedRoutesDeclarationFile(context, {});
if (!declaration) throw new Error('Expo Router did not produce route declarations');
writeFileSync(join(typesDirectory, 'router.d.ts'), declaration);

const routerTypes = readFileSync(join(typesDirectory, 'router.d.ts'), 'utf8');
for (const route of ['/tour', '/captain-apply']) {
  if (!routerTypes.includes(`pathname: \`${route}\``)) {
    throw new Error(`Expo Router declarations are missing ${route}`);
  }
}

execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '--noEmit', '--project', join(root, 'tsconfig.json')], {
  cwd: root,
  stdio: 'inherit',
  windowsHide: true,
});
execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '--noEmit', '--project', join(root, 'tsconfig.server.json')], {
  cwd: root,
  stdio: 'inherit',
  windowsHide: true,
});

console.log('App and server typecheck passed');
