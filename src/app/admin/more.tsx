// Wind Control on a phone: five tabs (Wind design system, TabBar). The rest live here; a desktop shows them in its side rail.
import { router } from 'expo-router';
import { AdminLine } from '../../admin-layout';
import { useSession } from '../../session';
import { Header, ListRow, Screen, useCopy } from '../../ui';

export default function AdminMore() {
  const { c } = useCopy();
  const { me } = useSession();
  const shop = !!me?.capabilities?.enabledServices?.includes('shop');
  return <Screen>
    <Header title={c.moreTab} />
    <AdminLine style={{ paddingVertical: 0 }}><ListRow icon="people-outline" label={c.usersTab} onPress={() => router.navigate('/admin/users')} /></AdminLine>
    <AdminLine style={{ paddingVertical: 0 }}><ListRow icon="cash-outline" label={c.cashTab} onPress={() => router.navigate('/admin/cash')} /></AdminLine>
    {shop && <AdminLine style={{ paddingVertical: 0 }}><ListRow icon="storefront-outline" label={c.adminShops} onPress={() => router.navigate('/admin/merchants')} /></AdminLine>}
    <AdminLine style={{ paddingVertical: 0 }}><ListRow icon="sparkles-outline" label={c.subscriptions} onPress={() => router.navigate('/admin/subscriptions')} /></AdminLine>
    <AdminLine style={{ paddingVertical: 0 }}><ListRow icon="map-outline" label={c.placeSuggestTitle} onPress={() => router.navigate('/admin/places' as never)} /></AdminLine>
    <AdminLine style={{ paddingVertical: 0 }}><ListRow icon="settings-outline" label={c.settings} onPress={() => router.navigate('/admin/settings')} /></AdminLine>
  </Screen>;
}
