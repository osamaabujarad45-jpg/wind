import { useState } from 'react';
import { Stack } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useProfileUpdates } from '../../profile-switch';
import { useSession } from '../../session';
import { ProfileDock } from '../../profile-dock';
import { TabBar, profileTabIcon, tabIcon, useCopy } from '../../ui';

export default function MerchantLayout() {
  const [dockOpen, setDockOpen] = useState(false);
  const { me } = useSession();
  const { c } = useCopy();
  const updates = useProfileUpdates();
  if (me?.accountProfile?.mode !== 'shop') return <Stack screenOptions={{ headerShown: false }} />;

  return <>
  <Tabs backBehavior="history" tabBar={props => <TabBar {...props} onAccountLongPress={() => setDockOpen(true)} />} screenOptions={{ headerShown: false }}>
    <Tabs.Screen name="index" options={{ title: c.orders, tabBarIcon: tabIcon('receipt-outline') }} />
    <Tabs.Screen name="catalogue" options={{ title: c.shopItems, tabBarIcon: tabIcon('pricetags-outline') }} />
    <Tabs.Screen name="shop" options={{ title: c.merchantMode, tabBarIcon: tabIcon('storefront-outline') }} />
    <Tabs.Screen name="account" options={{ title: c.account, tabBarIcon: profileTabIcon, tabBarBadge: updates || undefined }} />
    <Tabs.Screen name="order/[id]" options={{ href: null }} />
  </Tabs>
  <ProfileDock visible={dockOpen} onClose={() => setDockOpen(false)} />
  </>;
}
