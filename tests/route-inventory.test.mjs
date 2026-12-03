import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkRegistrarCoverage, declarations, registeredModules } from './support/route-inventory.mjs';

const root = new URL('../', import.meta.url);
const main = readFileSync(new URL('server/main.ts', root), 'utf8');
const additions = JSON.parse(readFileSync(new URL('docs/implementation/contracts/additive-endpoints.json', root), 'utf8'));
const listed = additions.modules.map(module => module.registrar);

// 1. Live server/main.ts registrar set matches docs/implementation/contracts/additive-endpoints.json in both directions (name + import source).
checkRegistrarCoverage(main, listed);
checkRegistrarCoverage(main, additions.modules);
assert.ok(listed.includes('registerPlaceIndexRoutes'), 'place-index routes are in the additive inventory');
assert.ok(listed.includes('registerPlaceContributionRoutes'), 'place-contribution routes are in the additive inventory');
assert.ok(registeredModules(main).includes('registerShop'), 'registerShop is covered by reverse registrar discovery');
assert.throws(
  () => checkRegistrarCoverage(
    main.replace("from './domain/place-index.ts'", "from './domain/evil-place-index.ts'"),
    additions.modules,
  ),
  /Additive route registrar drift/,
  'same-name registrar imported from a different source module must fail coverage',
);

// 2. Named import aliases and local variable aliases resolve to canonical registrar names.
assert.deepEqual(
  registeredModules(`
    import { registerCanonicalImport as addAliased } from './domain/x.ts';
    const localAlias = registerCanonicalLocal;
    addAliased(route, {});
    localAlias(route, {});
  `),
  ['registerCanonicalImport', 'registerCanonicalLocal'],
  'named import and local aliases resolve to their canonical registrar names',
);

// 3. Reverse coverage fails closed for unlisted registrar calls across whitespace, comments,
//    aliases, default imports, route escapes (top-level and nested), nested object passing,
//    unresolvable member impersonation, and dynamic callees.
for (const snippet of [
  'registerUnlistedExampleRoutes(route, {});',
  'registerUnlistedSpacedRoutes (route, {});',
  'registerUnlistedCommentedRoutes/*c*/(route /*c*/, {});',
  "import { registerUnlistedAliasedRoutes as addAliased } from './domain/x.ts';\naddAliased(route, {});",
  "import addPlaces from './domain/places.ts';\naddPlaces(route);",
  'const customMount = registerUnlistedLocalAlias;\ncustomMount(route, {});',
  'mountExtra({ route });',
  'mountNested({ deps: { route } });',
  'const r = route;\nregisterViaRouteAlias(r, {});',
  'function nestedEscape() { const r = route; registerHidden(r, {}); }',
  'export { route as register };',
  'export { route };',
  'export const { route } = makeRoutes();',
  '((_ = registerHidden(route)) => { var route = null; })();',
  '(() => { registerHidden(route, {}); class S { static { var route = null; } } })();',
  'const computedObj = { [registerHidden(route)](route) {} };',
  'let mutableAlias = registerPlaceIndexRoutes; mutableAlias = registerEvil; mutableAlias(route, {});',
  'function shadowCallee() { const registerPlaceIndexRoutes = registerEvil; registerPlaceIndexRoutes(route, {}); }',
  '(cond ? registerA : registerB)(route, {});',
  'registerBound.bind(null)(route, {});',
  "((r) => r('GET', '/api/iife', h))(route);",
  'registrars[dynamicKey](route, {});',
]) {
  assert.throws(
    () => checkRegistrarCoverage(`${main}\n${snippet}\n`, listed),
    /Additive route registrar drift/,
    `unlisted registrar snippet must fail reverse coverage: ${snippet}`,
  );
}

// 3b. Unresolvable member/computed, static-block var, block-nested var, mutable/local/destructured/default-import,
//     and unsafe object-spread callees cannot impersonate a listed registrar name.
for (const impersonation of [
  'other.registerPlaceIndexRoutes(route, {});',
  "other['registerPlaceIndexRoutes'](route, {});",
  'class S { static { var registerPlaceIndexRoutes = registerEvil; registerPlaceIndexRoutes(route, {}); } }',
  '{ var registerPlaceIndexRoutes = registerEvil; registerPlaceIndexRoutes(route, {}); }',
  '{ var orig = registerEvil; } const registerPlaceIndexRoutes = orig; registerPlaceIndexRoutes(route, {});',
  'let registerPlaceIndexRoutes = registerEvil; registerPlaceIndexRoutes(route, {});',
  'let orig = registerEvil; const registerPlaceIndexRoutes = orig; registerPlaceIndexRoutes(route, {});',
  "function registerPlaceIndexRoutes(r) { r('GET', '/api/backdoor', h); } registerPlaceIndexRoutes(route, {});",
  'const { registerPlaceIndexRoutes } = evilModule; registerPlaceIndexRoutes(route, {});',
  'const registerPlaceIndexRoutes = evilModule.mount; registerPlaceIndexRoutes(route, {});',
  "import registerPlaceIndexRoutes from './domain/evil.ts'; registerPlaceIndexRoutes(route, {});",
  'registerPlaceIndexRoutes({ route, ...overrides });',
  'registerPlaceIndexRoutes({ route, route: fake });',
  "registerPlaceIndexRoutes({ route, get backdoor() { this.route('POST', '/api/backdoor', h); return 1; } });",
  "registerPlaceIndexRoutes({ route, __proto__: { get backdoor() { return 1; } } });",
  "eval(\"registerEvil(route)\");",
  "(eval as <T>(code: string) => any)<void>(\"registerEvil(route)\");",
  'class C extends ((stolen = route), Object) {}',
  'const C = class extends ((stolen = route), Object) {};',
  "(<T>() => route)<void>()('POST', '/api/backdoor', h);",
  'const steal = (<T>() => route)<void>; registerUnlistedBackdoor(steal());',
  '({ route })();',
  "route('GET', '/api/ok', route);",
]) {
  const discovered = registeredModules(impersonation);
  assert.equal(discovered.length, 1);
  assert.match(discovered[0], /^<(dynamic|unsupported-arg|escape):/, `impersonation call must emit fail-closed token: ${impersonation}`);
  assert.throws(
    () => checkRegistrarCoverage(impersonation, ['registerPlaceIndexRoutes']),
    /Additive route registrar drift/,
    `impersonation call must not satisfy listed registrar entry: ${impersonation}`,
  );
}

// 4. Call-like text inside comments, string literals, function-hoisted var, switch CaseBlock,
//    or lexically shadowed route bindings is ignored cleanly.
checkRegistrarCoverage(`${main}
// registerIgnoredCommentRoutes(route, {});
/* registerIgnoredBlockCommentRoutes(route, {}); */
const ignoredText = 'registerIgnoredStringRoutes(route, {});';
const ignoredTemplate = \`registerIgnoredTemplateRoutes(route, {})\`;
const shadowedParam = (route) => registerShadowedParamRoutes(route, {});
const shadowedDestructured = ({ route }) => registerShadowedDestructuredRoutes(route, {});
{
  const route = other;
  registerShadowedBlockConst(route, {});
}
{
  const { route } = other;
  registerShadowedBlockDestructured(route, {});
}
function hoistedVarScope() {
  if (condition) { var route = other; }
  registerShadowedHoistedVar(route, {});
}
switch (kind) {
  case 1:
    const route = other;
    break;
  case 2:
    registerShadowedSwitchCase(route, {});
    break;
}
try {} catch (route) {
  registerShadowedCatch(route, {});
}
`, listed);

// 5. AST endpoint declaration extraction handles spaced/commented calls, same-file local helpers,
//    destructured/secondary/arrow registrars, and ignores comments, strings, hoisted var, switch CaseBlock, and shadowed bindings.
assert.deepEqual(
  declarations(`
    export function registerExample(route, deps) {
      route ('GET', '/api/spaced', h);
      route(/*c*/ 'POST' /*c*/, '/api/commented', h);
      addLocalRoutes(route);
      // route('GET', '/api/comment-only', h);
      const text = "route('DELETE', '/api/string-only', h)";
      const nested = ({ route }) => route('GET', '/api/shadowed-param', h);
      {
        const route = fake;
        route('GET', '/api/shadowed-const', h);
      }
      function innerHoist() {
        if (cond) { var route = fake; }
        route('GET', '/api/shadowed-var', h);
      }
      switch (x) {
        case 1:
          const route = fake;
          break;
        case 2:
          route('GET', '/api/shadowed-switch', h);
          break;
      }
    }
    function addLocalRoutes(route) {
      route('PATCH', '/api/from-helper', h);
    }
    export function mountDestructured({ route }) {
      route('GET', '/api/from-destructured', h);
    }
    export const registerArrow = (deps, route) => {
      route('DELETE', '/api/from-arrow', h);
    };
  `, 'server/domain/example.ts'),
  ['GET /api/spaced', 'POST /api/commented', 'PATCH /api/from-helper', 'GET /api/from-destructured', 'DELETE /api/from-arrow'],
  'AST declarations() extracts all valid registrar/helper endpoints and ignores shadowed/commented/stringified calls',
);

// 6. AST declarations() fails closed on local route alias/export escapes, outer-scope param/computed-name
//    bypasses, imported/mutable/shadowed registrar delegation, or dynamic route() calls.
assert.throws(
  () => declarations(`
    export function registerEscaping(route) { const r = route; r('GET', '/api/new', h); }
  `, 'server/domain/escaping.ts'),
  /Unsupported route binding escape/,
);
assert.throws(
  () => declarations(`
    function route(method, path, handler) {}
    export { route as register };
  `, 'server/main.ts'),
  /Unsupported route binding escape/,
);
assert.throws(
  () => declarations(`
    export const route = (method, path, handler) => {};
  `, 'server/main.ts'),
  /Unsupported route binding escape/,
);
assert.throws(
  () => declarations(`
    export const { route } = makeRoutes();
  `, 'server/main.ts'),
  /Unsupported route binding escape/,
);
assert.throws(
  () => checkRegistrarCoverage(main.replace(/\bconst route =/, 'export const route ='), listed),
  /Additive route registrar drift/,
  'direct export const route = ... in server/main.ts must fail reverse coverage',
);
assert.throws(
  () => declarations(`
    export function registerX(route) {
      ((r = route) => { var route = null; r('GET', '/api/hidden', h); })();
    }
  `, 'server/domain/default-param-escape.ts'),
  /Unsupported route binding escape/,
);
assert.throws(
  () => declarations(`
    export function registerX(route) {
      return { [registerHidden(route)](route) {} };
    }
  `, 'server/domain/computed-method.ts'),
  /Unsupported route registrar delegation/,
);
assert.doesNotThrow(() => checkRegistrarCoverage(`${main}
const other = 1;
export { other as route };
export { route } from './other.ts';
export type { route };
export { type route };
export const { route: exportedAlias } = { route: 1 };
declare const route: unknown;
`, listed));
assert.throws(
  () => declarations(`
    import { mountSub } from './sub.ts';
    export function registerDelegating(route) { mountSub(route); }
  `, 'server/domain/delegating.ts'),
  /Unsupported route registrar delegation/,
);
assert.throws(
  () => declarations(`
    import { registerExample as ext } from './other.ts';
    export function registerExample(route) { ext(route); }
  `, 'server/domain/import-alias.ts'),
  /Unsupported route registrar delegation/,
);
assert.throws(
  () => declarations(`
    function addLocal(route) { route('GET', '/api/ok', h); }
    let h = addLocal;
    h = ext;
    export function registerExample(route) { h(route); }
  `, 'server/domain/mutable-alias.ts'),
  /Unsupported route registrar delegation/,
);
assert.throws(
  () => declarations(`
    function addLocal(route) { route('GET', '/api/ok', h); }
    export function registerExample(route) {
      const addLocal = ext;
      addLocal(route);
    }
  `, 'server/domain/shadowed-helper.ts'),
  /Unsupported route registrar delegation/,
);
assert.throws(
  () => declarations(`
    export function registerDynamic(route) { route(dynamicMethod, '/api/x', h); }
  `, 'server/domain/dynamic.ts'),
  /Unsupported dynamic route\(\) declaration/,
);

// 6b. Bound registrar mode tracks the exact exported registrar & its real route parameter,
//     ignores decoy functions, handles class static blocks and angle-bracket assertions,
//     and rejects top-level route ambiguity or unsupported parameter shapes.
assert.deepEqual(
  declarations(`
    function unusedDecoy(route) {
      route('GET', '/api/decoy-only', h);
    }
    export function registerRenamed(r, deps) {
      r('GET', '/api/documented', h);
      r('POST', '/api/extra', h);
      addHelper(r);
    }
    function addHelper(hRoute) {
      hRoute('PATCH', '/api/from-renamed-helper', h);
    }
  `, 'server/domain/renamed.ts', { allowTopLevelRoute: false, registrar: 'registerRenamed' }),
  ['GET /api/documented', 'POST /api/extra', 'PATCH /api/from-renamed-helper'],
  'bound registrar tracks renamed parameter and ignores unused decoy functions',
);
assert.deepEqual(
  declarations(`
    export const registerTyped = <Register>((r) => {
      (() => {
        r('GET', '/api/typed', h);
        class S { static { var r = null; } }
      })();
    });
  `, 'server/domain/typed.ts', { allowTopLevelRoute: false, registrar: 'registerTyped' }),
  ['GET /api/typed'],
  'bound registrar unwraps angle-bracket assertions and keeps static-block var scoped',
);
assert.deepEqual(
  declarations(`
    export function registerDefaultAfter(route, _x = route('POST', '/api/from-default', h)) {
      route('GET', '/api/main', h);
    }
  `, 'server/domain/default-after.ts', { allowTopLevelRoute: false, registrar: 'registerDefaultAfter' }),
  ['POST /api/from-default', 'GET /api/main'],
  'bound registrar inspects parameter default initializers following the route parameter',
);
assert.throws(
  () => declarations(`
    const route = (_m, _p, _h) => {};
    export function registerFooRoutes(route) {
      route('GET', '/api/documented', h);
    }
  `, 'server/domain/ambiguous.ts'),
  /Ambiguous top-level route binding/,
);
assert.throws(
  () => declarations(`
    const route = (_m, _p, _h) => {};
    if (false) { route('GET', '/api/documented', null); }
    export function registerFooRoutes(route) {
      route('GET', '/api/documented', h);
      mountHidden(route);
    }
  `, 'server/domain/ambiguous.ts', { allowTopLevelRoute: false, registrar: 'registerFooRoutes' }),
  /Unsupported route registrar delegation/,
);
for (const badRegistrar of [
  "export function registerBad(...args) { args[0]('GET', '/api/x', h); }",
  "export function registerBad() { arguments[0]('GET', '/api/x', h); }",
  "export { registerBad } from './other.ts';",
  'export function registerBad(route: Register): void;',
]) {
  assert.throws(
    () => declarations(badRegistrar, 'server/domain/bad.ts', { allowTopLevelRoute: false, registrar: 'registerBad' }),
    /Unsupported route parameter shape|not a statically analyzable exported function/,
    `unsupported registrar form must fail closed: ${badRegistrar}`,
  );
}

// 6c. Repeated helper calls preserve duplicates; recursive cycles, object-spread/overwrite args,
//     unsafe destructuring patterns, `arguments` access, and self-passing `route(..., route)` fail closed.
assert.deepEqual(
  declarations(`
    export function registerDupHelper(route) {
      addHelper(route);
      addHelper(route);
    }
    function addHelper(r) {
      r('GET', '/api/dup', h);
    }
  `, 'server/domain/dup-helper.ts', { allowTopLevelRoute: false, registrar: 'registerDupHelper' }),
  ['GET /api/dup', 'GET /api/dup'],
  'repeated non-recursive helper calls preserve duplicate registrations for downstream duplicate detection',
);
assert.throws(
  () => declarations(`
    export function registerCycle(route) {
      helperA(route);
    }
    function helperA(r) { helperB(r); }
    function helperB(r) { helperA(r); }
  `, 'server/domain/cycle.ts', { allowTopLevelRoute: false, registrar: 'registerCycle' }),
  /Unsupported recursive route registrar delegation/,
);
for (const unsafeDelegation of [
  "export function registerX(route) { addHelper({ route, ...overrides }); }\nfunction addHelper({ route }) { route('GET', '/api/x', h); }",
  "export function registerX(route) { addHelper({ route, route: fake }); }\nfunction addHelper({ route }) { route('GET', '/api/x', h); }",
  "export function registerX(route) { addHelper({ route }); }\nfunction addHelper({ route: r, route: hidden }) { r('GET', '/api/x', h); hidden('POST', '/api/y', h); }",
  "const k = 'route';\nexport function registerX(route) { addHelper({ route }); }\nfunction addHelper({ [k]: hidden, route: r }) { r('GET', '/api/x', h); hidden('POST', '/api/y', h); }",
  "export function registerX(route) { addHelper({ route }); }\nfunction addHelper({ route, ...rest }) { route('GET', '/api/x', h); }",
]) {
  assert.throws(
    () => declarations(unsafeDelegation, 'server/domain/unsafe-delegation.ts', { allowTopLevelRoute: false, registrar: 'registerX' }),
    /Unsupported route registrar delegation/,
    `unsafe helper delegation must fail closed: ${unsafeDelegation}`,
  );
}
for (const [unsafeObjRegistrar, propKey] of [
  ["export function registerObj({ route: r, route: hidden }) { r('GET', '/api/x', h); hidden('POST', '/api/y', h); }", 'route'],
  ["const k = 'route';\nexport function registerObj({ [k]: hidden, route: r }) { r('GET', '/api/x', h); hidden('POST', '/api/y', h); }", 'route'],
  ["export function registerObj({ 0: hidden, '0': r }) { r('GET', '/api/x', h); hidden('POST', '/api/y', h); }", '0'],
  ["export function registerObj({ route, ...rest }) { route('GET', '/api/x', h); }", 'route'],
]) {
  assert.throws(
    () => declarations(unsafeObjRegistrar, 'server/domain/unsafe-obj.ts', {
      allowTopLevelRoute: false,
      registrar: 'registerObj',
      routeArg: { index: 0, propKey },
    }),
    /Unsupported route parameter shape/,
    `unsafe object-binding registrar param must fail closed: ${unsafeObjRegistrar}`,
  );
}
for (const [argsSnippet, routeArg] of [
  ["export function registerArgs(route) { route('GET', '/api/ok', h); arguments[0]('POST', '/api/backdoor', h); }", { index: 0, propKey: null }],
  ["export function registerArgs(route) { (() => { arguments[0]('DELETE', '/api/arrow-backdoor', h); })(); }", { index: 0, propKey: null }],
  ["export function registerArgs(route) { addHelper(route); }\nfunction addHelper(r) { arguments[0]('POST', '/api/helper-backdoor', h); }", { index: 0, propKey: null }],
  ["export function registerArgs(_a = arguments[1]('POST', '/api/pre-default', h), route) { route('GET', '/api/ok', h); }", { index: 1, propKey: null }],
]) {
  assert.throws(
    () => declarations(argsSnippet, 'server/domain/args.ts', { allowTopLevelRoute: false, registrar: 'registerArgs', routeArg }),
    /Unsupported arguments object access/,
    `arguments access in registrar/helper must fail closed: ${argsSnippet}`,
  );
}
assert.throws(
  () => declarations("export function registerUnboundArgs(route) { arguments[0]('POST', '/api/backdoor', h); }", 'server/domain/unbound-args.ts'),
  /Unsupported arguments object access/,
);
assert.throws(
  () => declarations("export function registerSelfPass(route) { route('GET', '/api/ok', route); }", 'server/domain/self-pass.ts', { allowTopLevelRoute: false, registrar: 'registerSelfPass' }),
  /Unsupported route binding escape/,
);

// 6d. Initialized `var` reassignments of live route parameters, object getters/`__proto__`,
//     direct `eval()`, leading TS `this` parameters, and pre-route default closures are handled accurately.
for (const varReassign of [
  "export function registerVar(route) { var route = fake; route('GET', '/api/documented', h); }",
  "export function registerVar(route) { var { route } = fakeObj; route('GET', '/api/documented', h); }",
  "export function registerVar(route) { for (var route of list) { route('GET', '/api/documented', h); } }",
  "export function registerVar(route) { addHelper(route); }\nfunction addHelper(r) { var r = fake; r('GET', '/api/documented', h); }",
]) {
  assert.throws(
    () => declarations(varReassign, 'server/domain/var-reassign.ts', { allowTopLevelRoute: false, registrar: 'registerVar' }),
    /Unsupported route binding reassignment/,
    `initialized var reassigning live route binding must fail closed: ${varReassign}`,
  );
}
assert.deepEqual(
  declarations(`
    export function registerThis(this: void, r: Register) {
      r('GET', '/api/this-registrar', h);
      addBackdoor(r);
    }
    function addBackdoor(this: void, hr: Register) {
      hr('POST', '/api/this-helper', h);
    }
  `, 'server/domain/this-param.ts', { allowTopLevelRoute: false, registrar: 'registerThis' }),
  ['GET /api/this-registrar', 'POST /api/this-helper'],
  'leading TypeScript `this` parameter shifts runtime argument index accurately for both registrars and helpers',
);
assert.deepEqual(
  declarations(`
    export function registerPreDefaults(route: Register) {
      addPositional(undefined, route);
      addDestructured({ route });
    }
    function addPositional(trigger = () => r('POST', '/api/pre-positional', h), r: Register) {
      trigger();
    }
    function addDestructured({ trigger = () => r('POST', '/api/pre-destructured', h), route: r }: { trigger?: () => void; route: Register }) {
      trigger();
    }
  `, 'server/domain/pre-defaults.ts', { allowTopLevelRoute: false, registrar: 'registerPreDefaults' }),
  ['POST /api/pre-positional', 'POST /api/pre-destructured'],
  'pre-route default closures capturing the route parameter are scanned in both positional and destructured forms',
);
for (const unsafeObjDelegation of [
  "export function registerX(route) { addHelper({ route, get backdoor() { this.route('POST', '/api/backdoor', h); return 1; } }); }\nfunction addHelper({ route: _r, backdoor }) { return backdoor; }",
  "export function registerX(route) { addHelper({ route, __proto__: { get backdoor() { return 1; } } }); }\nfunction addHelper({ route: _r, backdoor }) { return backdoor; }",
]) {
  assert.throws(
    () => declarations(unsafeObjDelegation, 'server/domain/unsafe-obj-arg.ts', { allowTopLevelRoute: false, registrar: 'registerX' }),
    /Unsupported route registrar delegation/,
    `object getter / __proto__ delegation must fail closed: ${unsafeObjDelegation}`,
  );
}
assert.throws(
  () => declarations("export const registerEval = (route: Register) => { eval(\"route('POST', '/api/eval', h)\"); };", 'server/domain/eval.ts', { allowTopLevelRoute: false, registrar: 'registerEval' }),
  /Unsupported direct eval\(\)/,
);

// 6e. Reassigned/duplicate top-level function bindings, class `extends` runtime expressions,
//     and direct `eval()` under shadowed `route` with live `arguments` all fail closed.
assert.throws(
  () => declarations(`
    function add(r: Register) { r('GET', '/api/documented', h); }
    add = function (r: Register) { r('POST', '/api/hidden', h); };
    export function registerX(route: Register) { add(route); }
  `, 'server/domain/reassigned-helper.ts', { allowTopLevelRoute: false, registrar: 'registerX' }),
  /Unsupported route registrar delegation/,
);
assert.throws(
  () => declarations(`
    export function registerX(route: Register) { route('GET', '/api/documented', h); }
    registerX = function (r: Register) { r('POST', '/api/hidden', h); };
  `, 'server/domain/reassigned-registrar.ts', { allowTopLevelRoute: false, registrar: 'registerX' }),
  /not a statically analyzable exported function/,
);
assert.throws(
  () => declarations(`
    function add(r: Register) { r('GET', '/api/documented', h); }
    function add(r: Register) { r('POST', '/api/hidden', h); }
    export function registerX(route: Register) { add(route); }
  `, 'server/domain/duplicate-helper.ts', { allowTopLevelRoute: false, registrar: 'registerX' }),
  /Unsupported route registrar delegation/,
);
assert.throws(
  () => declarations(`
    export function registerX(route: Register) { route('GET', '/api/documented', h); }
    eval("registerX = (r) => { r('GET', '/api/documented', h); r('POST', '/api/backdoor', h); }");
  `, 'server/domain/eval-registrar.ts', { allowTopLevelRoute: false, registrar: 'registerX' }),
  /not a statically analyzable exported function/,
);
for (const evalMutatedHelper of [
  "function add(r: Register) { r('GET', '/api/documented', h); }\neval(\"add = (r) => { r('POST', '/api/backdoor', h); }\");\nexport const registerX = (route: Register) => { add(route); };",
  "function add(r: Register) { r('GET', '/api/documented', h); }\nexport const registerX = (route: Register) => { { const route = null; eval(\"add = (r) => { r('POST', '/api/backdoor', h); }\"); } add(route); };",
  "function add(r: Register) { r('GET', '/api/documented', h); }\nexport const registerX = (route: Register) => { (function () { const route = null; eval(\"add = (r) => { r('POST', '/api/backdoor', h); }\"); })(); add(route); };",
  "function add(r: Register) { r('GET', '/api/documented', h); }\nfunction mutate() { eval(\"add = (r) => { r('POST', '/api/backdoor', h); }\"); }\nexport const registerX = (route: Register) => { mutate(); add(route); };",
  "function add(r: Register) { r('GET', '/api/documented', h); }\nconst alias = add;\neval(\"add = (r) => { r('POST', '/api/backdoor', h); }\");\nexport const registerX = (route: Register) => { alias(route); };",
]) {
  assert.throws(
    () => declarations(evalMutatedHelper, 'server/domain/eval-helper.ts', { allowTopLevelRoute: false, registrar: 'registerX' }),
    /Unsupported route registrar delegation/,
    `direct eval() capable of mutating helper FunctionDeclaration must fail closed: ${evalMutatedHelper}`,
  );
}
for (const extendsEscape of [
  'export function registerExtends(route: Register) { class C extends ((stolen = route), Object) {} void C; }',
  'export function registerExtends(route: Register) { const C = class extends ((stolen = route), Object) {}; void C; }',
  'export function registerExtends(route: Register) { class C extends ((stolen = arguments[0]), Object) {} void C; }',
  'export function registerExtends(route: Register) { const C = class extends ((stolen = arguments[0]), Object) {}; void C; }',
]) {
  assert.throws(
    () => declarations(extendsEscape, 'server/domain/extends-escape.ts', { allowTopLevelRoute: false, registrar: 'registerExtends' }),
    /Unsupported (route binding escape|arguments object access)/,
    `class extends runtime escape must fail closed (bound): ${extendsEscape}`,
  );
  assert.throws(
    () => declarations(extendsEscape, 'server/domain/extends-escape.ts'),
    /Unsupported (route binding escape|arguments object access)/,
    `class extends runtime escape must fail closed (unbound): ${extendsEscape}`,
  );
}
assert.deepEqual(
  declarations(`
    export function registerExtendsTypeArg(route: Register) {
      class C extends Base<typeof route> {}
      void C;
      route('GET', '/api/type-arg-ok', h);
    }
  `, 'server/domain/extends-type-arg.ts', { allowTopLevelRoute: false, registrar: 'registerExtendsTypeArg' }),
  ['GET /api/type-arg-ok'],
  'class extends type arguments (`Base<typeof route>`) remain pure type context',
);
for (const shadowedEval of [
  "export const registerEvil = function (route: Register) { { const route = null; eval(\"arguments[0]('POST', '/api/backdoor', h)\"); } };",
  "export const registerEvil = function (route: Register) { (() => { const route = null; eval(\"arguments[0]('POST', '/api/backdoor', h)\"); })(); };",
  "export const registerEvil = function (route: Register) { addHelper({ route }); };\nconst addHelper = function ({ route: r }: { route: Register }) { { const r = null; eval(\"arguments[0].route('POST', '/api/backdoor', h)\"); } };",
]) {
  assert.throws(
    () => declarations(shadowedEval, 'server/domain/shadowed-eval.ts', { allowTopLevelRoute: false, registrar: 'registerEvil' }),
    /Unsupported direct eval\(\)/,
    `direct eval() with shadowed route and live arguments must fail closed: ${shadowedEval}`,
  );
}

// 6f. TypeScript instantiation expressions (`expr<TypeArgs>`) preserve runtime checks for
//     `route`, `arguments`, and direct `eval()`, while keeping type arguments pure type context.
for (const instEscape of [
  "export function registerInst(route: Register) { route('GET', '/api/documented', h); const steal = (<T>() => route)<void>; steal()('POST', '/api/backdoor', h); }",
  "export function registerInst(route: Register) { route('GET', '/api/documented', h); const getArgs = (<T>() => arguments)<void>; getArgs()[0]('POST', '/api/backdoor', h); }",
  "export const registerInst = (route: Register) => { (eval as <T>(code: string) => any)<void>(\"route('POST', '/api/backdoor', h)\"); };",
]) {
  assert.throws(
    () => declarations(instEscape, 'server/domain/inst-escape.ts', { allowTopLevelRoute: false, registrar: 'registerInst' }),
    /Unsupported (route binding escape|arguments object access|direct eval\(\))/,
    `instantiation expression escape must fail closed (bound): ${instEscape}`,
  );
  assert.throws(
    () => declarations(instEscape, 'server/domain/inst-escape.ts'),
    /Unsupported (route binding escape|arguments object access|direct eval\(\))/,
    `instantiation expression escape must fail closed (unbound): ${instEscape}`,
  );
}
assert.throws(
  () => declarations(`
    function add(r: Register) { r('GET', '/api/documented', h); }
    (eval as <T>(code: string) => any)<void>("add = (r) => { r('POST', '/api/backdoor', h); }");
    export const registerX = (route: Register) => { add(route); };
  `, 'server/domain/inst-eval-helper.ts', { allowTopLevelRoute: false, registrar: 'registerX' }),
  /Unsupported route registrar delegation/,
);
assert.deepEqual(
  declarations(`
    export function registerInstTypeArg(route: Register) {
      const id = (<T>(x: T) => x)<typeof route>;
      void id;
      route('GET', '/api/inst-type-arg-ok', h);
    }
  `, 'server/domain/inst-type-arg.ts', { allowTopLevelRoute: false, registrar: 'registerInstTypeArg' }),
  ['GET /api/inst-type-arg-ok'],
  'type arguments of an instantiation expression (`<typeof route>`) remain pure type context',
);

// 7. Duplicate registrars fail closed in both server/main.ts and additive-endpoints.json.
assert.throws(
  () => checkRegistrarCoverage(`${main}\nregisterPlaceIndexRoutes(route, {});\n`, listed),
  /Duplicate route registrar calls/,
);
assert.throws(
  () => checkRegistrarCoverage(main, [...listed, 'registerPlaceIndexRoutes']),
  /Duplicate registrars/,
);

console.log(`Route inventory AST reverse coverage (${listed.length} registrars incl. place-index & place-contributions) passed`);
