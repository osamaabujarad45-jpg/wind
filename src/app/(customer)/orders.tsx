import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { isOpen, type Service } from '../../model';
import { bookingService, personalServices, type PersonalService } from '../../personal-services';
import { MoreOrders, OrderRow, useOrders } from '../../parts';
import { useSession } from '../../session';
import { space } from '../../theme';
import { useTheme } from '../../theme-context';
import { Button, Choices, ErrorText, FilterChips, Header, Screen, Txt, useCopy } from '../../ui';
import { SkeletonList } from '../../wind-kit';

const orderLine = (service: Service): PersonalService => service === 'parcel' || service === 'freight' ? 'send' : service;

export default function Orders() {
  const { c, err } = useCopy();
  const { palette } = useTheme();
  const { me } = useSession();
  const { data, error, reload, more } = useOrders('/orders', 10_000);
  const [period, setPeriod] = useState<'current' | 'past'>('current');
  const [selectedService, setService] = useState<PersonalService | 'all'>('all');
  const labels = { ride: c.personalRide, send: c.personalSend, shop: c.personalShop };
  const periodOrders = data?.filter(order => isOpen(order) === (period === 'current'));
  const enabled = me?.capabilities?.enabledServices ?? ['parcel'];
  const existingLines = new Set(periodOrders?.map(order => orderLine(order.service)));
  const lines = personalServices.filter(line => bookingService(line, enabled) || existingLines.has(line));
  const service = selectedService !== 'all' && lines.includes(selectedService) ? selectedService : 'all';
  const visible = service === 'all' ? periodOrders : periodOrders?.filter(order => orderLine(order.service) === service);
  const empty = visible?.length === 0;
  const footer = !visible && error ? <Button title={c.retry} onPress={reload} />
    : empty && period === 'current' && service === 'all' ? <Button title={c.home} onPress={() => router.navigate('/')} /> : undefined;
  return <Screen onRefresh={reload} footer={footer}>
    <Header title={c.orders} />
    <Choices tabs="underline" label={c.orders} items={[{ key: 'current', label: c.personalCurrent }, { key: 'past', label: c.personalPast }]}
      value={period} onChange={setPeriod} />
    {lines.length > 0 && <FilterChips label={c.personalServices} items={[{ key: 'all', label: c.all }, ...lines.map(key => ({ key, label: labels[key] }))]}
      value={service} onChange={setService} />}
    <ErrorText>{error && err(error)}</ErrorText>
    {!visible ? !error && <SkeletonList rows={4} /> : <>
      {empty ? <View style={{ gap: space[2], alignItems: 'center', paddingVertical: space[8] }}>
        <Ionicons name="receipt-outline" size={28} color={palette.olive} />
        <Txt variant="h2" center header>{service !== 'all' ? c.noOrdersFilter : period === 'current' ? c.personalNoCurrent : c.personalNoPast}</Txt>
      </View> : visible.map(order => <View key={order.id} style={{ borderBottomColor: palette.line, borderBottomWidth: StyleSheet.hairlineWidth }}>
        <OrderRow order={order} grounded />
      </View>)}
      {period === 'past' && <MoreOrders more={more} />}
    </>}
  </Screen>;
}
