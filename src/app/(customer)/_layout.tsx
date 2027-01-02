import { Tabs } from 'expo-router/js-tabs';
import { useProfileUpdates } from '../../profile-switch';
import { profileTabIcon, TabBar, tabIcon, useCopy } from '../../ui';
import { mapHostSupported, mapSceneStyle } from '../../map-host';

export default function CustomerTabs() {
  const { c } = useCopy();
  const updates = useProfileUpdates();
  return <Tabs tabBar={props => <TabBar {...props} />} screenOptions={{ headerShown: false }}>
    {/* Android and web shared hosts show through Home's scene. The scene style is box-none; iOS retains its own map. */}
    <Tabs.Screen name="index" options={{ title: c.home, tabBarIcon: tabIcon('home-outline'), ...(mapHostSupported() && { sceneStyle: mapSceneStyle }) }} />
    <Tabs.Screen name="orders" options={{ title: c.orders, tabBarIcon: tabIcon('receipt-outline') }} />
    <Tabs.Screen name="account" options={{ title: c.account, tabBarIcon: profileTabIcon, tabBarBadge: updates || undefined }} />
  </Tabs>;
}
