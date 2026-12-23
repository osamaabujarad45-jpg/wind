import { Tabs } from 'expo-router/js-tabs';
import { useProfileUpdates } from '../../profile-switch';
import { profileTabIcon, TabBar, tabIcon, useCopy } from '../../ui';
import { mapHostSupported } from '../../map-host';

export default function CustomerTabs() {
  const { c } = useCopy();
  const updates = useProfileUpdates();
  return <Tabs tabBar={props => <TabBar {...props} />} screenOptions={{ headerShown: false }}>
    {/* Android's shared host shows through Home's scene. The scene style is box-none; iOS and web retain their own map. */}
    <Tabs.Screen name="index" options={{ title: c.home, tabBarIcon: tabIcon('home-outline'), ...(mapHostSupported() && { sceneStyle: { backgroundColor: 'transparent', pointerEvents: 'box-none' as const } }) }} />
    <Tabs.Screen name="orders" options={{ title: c.orders, tabBarIcon: tabIcon('receipt-outline') }} />
    <Tabs.Screen name="account" options={{ title: c.account, tabBarIcon: profileTabIcon, tabBarBadge: updates || undefined }} />
  </Tabs>;
}
