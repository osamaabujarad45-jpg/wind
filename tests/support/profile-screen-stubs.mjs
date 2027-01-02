// Shared lightweight stub modules for tests that load src/app/profiles.tsx in a VM context.
import * as model from '../../src/model.ts';

const safePushRoute = /^\/(?!\/)[^\\#\s]*$/;
const normalizePushUrl = raw => typeof raw === 'string' && safePushRoute.test(raw) ? raw : null;
const noopFalse = () => false;

export function baseProfileModules(c, overrides = {}) {
  return {
    '../push-route': { normalizePushUrl },
    '../captain-application-status': { useDeclinedCaptainApplication: noopFalse },
    '../model': model,
    '../theme-context': { useTheme: () => ({ palette: { warn: '#8A5A00', card: '#FFFFFF' }, colors: {}, shadow: {} }) },
    '../profile-row': { ProfileRow: 'ProfileRow' },
    '../theme': { radius: {}, sizes: {}, space: [] },
    '../ui': {
      Avatar: 'Avatar', BoundedFooter: 'BoundedFooter', Button: 'Button', Choices: 'Choices', ErrorText: 'ErrorText',
      Field: 'Field', fill: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k])), Header: 'Header', IconButton: 'IconButton',
      ListGroup: 'ListGroup', ListRow: 'ListRow', Row: 'Row', Screen: 'Screen', Txt: 'Txt',
      useCopy: () => ({ c, err: e => e?.message ?? String(e) }),
    },
    ...overrides,
  };
}
