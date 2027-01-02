import { useSyncExternalStore, type ReactNode } from 'react';
import { Platform, ScrollView } from 'react-native';
import { clientUpdateRequired, subscribeClientUpdate } from './api-client';
import { ProfileDock } from './profile-dock';
import { useSession } from './session';
import { useTheme } from './theme-context';
import { Loading } from './ui';
import { useDeferredComponent } from './use-deferred-component';

const loadDriver = () => import('./driver-work').then(module => module.DriverWorkProvider);

// An offline launch can show the saved read-only context. Once a person
// signs in, the cached identity, role and workspace must still match.
export function visibleSummary({ me, offlineSummary }: Pick<ReturnType<typeof useSession>, 'me' | 'offlineSummary'>) {
  if (!me || !offlineSummary) return offlineSummary;
  if (me.user.status !== 'active' || me.accountProfile?.mode === 'shop') return null;
  if (me.user.id !== offlineSummary.actorId || me.user.role !== offlineSummary.role) return null;
  return offlineSummary;
}

export function DriverWorkProvider({ children }: { children: ReactNode }) {
  const { me } = useSession();
  if (me?.user.role !== 'driver') return children;
  return <CaptainRuntime key={me.user.id}>{children}</CaptainRuntime>;
}

function useWorkspaceReady() {
  const { ready, offline, locationCleanupRequired, recoveryGate } = useSession();
  const mustUpdate = useSyncExternalStore(subscribeClientUpdate, clientUpdateRequired);
  if (!ready || mustUpdate) return false;
  if (locationCleanupRequired || recoveryGate) return false;
  return !offline;
}

// The modal must survive the same person's role switch, including the
// interval while the captain runtime loads and the navigator is replaced.
export function SessionDock() {
  const { signingOut, me } = useSession();
  const ready = useWorkspaceReady();
  if (!ready || signingOut) return null;
  return me?.user.status === 'active' ? <ProfileDock key={me.user.id} /> : null;
}

function CaptainRuntime({ children }: { children: ReactNode }) {
  const { Component: Runtime, status } = useDeferredComponent(loadDriver, Platform.OS === 'web');
  const ready = useWorkspaceReady();
  const { palette } = useTheme();
  if (Runtime) return <Runtime>{children}</Runtime>;
  // Routes owns the global recovery gates. Only an interactive captain
  // workspace must wait for the real presence, orders and GPS provider.
  if (!ready) return children;
  return <ScrollView style={{ flex: 1, backgroundColor: palette.paper }}
    contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 24 }}>
    <Loading {...status} />
  </ScrollView>;
}
