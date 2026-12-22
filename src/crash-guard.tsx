// A screen that throws while drawing must not take the whole app with it: the person keeps a way to try again and a way Home.
import { Component, useEffect, type ReactNode } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { reloadForRelease } from './release-reload';
import { space } from './theme';
import { useTheme } from './theme-context';
import { Button, Empty, useCopy } from './ui';

export class CrashGuard extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null };
  static getDerivedStateFromError(error: unknown) { return { error: error ?? new Error('unknown') }; }
  componentDidCatch(error: unknown) { console.error(error); }
  render() {
    return this.state.error ? <Crashed error={this.state.error} onReset={() => this.setState({ error: null })} /> : this.props.children;
  }
}

function Crashed({ error, onReset }: { error: unknown; onReset: () => void }) {
  const { palette } = useTheme();
  const { c } = useCopy();
  useEffect(() => { reloadForRelease(error); }, [error]);
  return <View style={{ flex: 1, justifyContent: 'center', padding: space[6], backgroundColor: palette.paper }}>
    <Empty icon="refresh-circle-outline" title={c.err_generic} action={<View style={{ gap: space[2] }}>
      <Button title={c.retry} icon="refresh" onPress={() => { if (!reloadForRelease(error)) onReset(); }} />
      <Button title={c.home} variant="ghost" onPress={() => { onReset(); router.replace('/'); }} />
    </View>} />
  </View>;
}
