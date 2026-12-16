import { router } from 'expo-router';
import { Button, Empty, Header, Screen, useCopy } from '../ui';

export default function NotFoundScreen() {
  const { c } = useCopy();
  return <Screen>
    <Header title={c.notFoundTitle} />
    <Empty icon="help-circle-outline" title={c.notFoundTitle} body={c.err_not_found}
      action={<Button title={c.home} onPress={() => router.replace('/')} />} />
  </Screen>;
}
