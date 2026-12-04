import { Tabs } from 'expo-router/js-tabs';
import { useProfileUpdates } from '../../profile-switch';
import { TabBar, tabIcon, useCopy } from '../../ui';
import { mapHostSupported } from '../../map-host';

export default function CustomerTabs() {
  const { c } = useCopy();
  const updates = useProfileUpdates();
  return <Tabs tabBar={props => <TabBar {...props} />} screenOptions={{ headerShown: false }}>
    {/* Home draws on the shared map host (FLOWS D7): its scene lets the page under the stack show through. */}
    <Tabs.Screen name="index" options={{ title: c.home, tabBarIcon: tabIcon('home-outline'), ...(mapHostSupported() && { sceneStyle: { backgroundColor: 'transparent' } }) }} />
    <Tabs.Screen name="orders" options={{ title: c.orders, tabBarIcon: tabIcon('receipt-outline') }} />
    <Tabs.Screen name="account" options={{ title: c.account, tabBarIcon: tabIcon('person-outline'), tabBarBadge: updates || undefined }} />
  </Tabs>;
}
