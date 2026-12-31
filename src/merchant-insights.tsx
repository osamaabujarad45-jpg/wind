import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useApi } from './api';
import { isolate, ltr } from './model';
import { fill, Choices, Row, Txt, useCopy } from './ui';
import { Plate, PlateRow } from './order-plates';
import { space } from './theme';
import { qtyLabel } from './shop-ui';

type Summary = {
  range: 'today' | '7d'; completedOrders: number; grossGoodsAgorot: number; commissionAgorot: number; commissionBps: number;
  topItems: { itemId: number | null; nameAr: string; nameEn: string; qtyMilli: number; byWeight: boolean; revenueAgorot: number }[];
  avgPrepMinutes: number | null;
};

export function MerchantInsights() {
  const { c, language, money } = useCopy();
  const [range, setRange] = useState<'today' | '7d'>('today');
  const { data } = useApi<Summary>(`/merchant/summary?range=${range}`, 30_000);
  const [lastSummary, setLastSummary] = useState<Summary | null>(null);
  useEffect(() => {
    if (!data) return;
    const timer = setTimeout(() => setLastSummary(data), 0);
    return () => clearTimeout(timer);
  }, [data]);
  const summary = data ?? lastSummary;
  if (!summary) return null;
  const name = (item: Summary['topItems'][number]) => isolate(language === 'ar' ? item.nameAr : item.nameEn);
  return <Plate>
    <PlateRow pad>
      <Choices label={c.merchantSales} value={range} onChange={value => setRange(value as 'today' | '7d')} items={[{ key: 'today', label: c.today }, { key: '7d', label: c.merchant7Days }]} />
      <Txt variant="caption">{c.merchantSales}</Txt>
      <Txt variant="display" style={{ fontVariant: ['tabular-nums'], marginTop: space[3] }}>{money(summary.grossGoodsAgorot / 100)}</Txt>
      <Row gap={space[4]} style={{ flexWrap: 'wrap', marginTop: space[3] }}>
        <ViewMetric caption={c.merchantOrdersDone} value={ltr(String(summary.completedOrders))} />
        <ViewMetric caption={fill(c.merchantCommission, { p: ltr(`${(summary.commissionBps / 100).toFixed(summary.commissionBps % 100 ? 1 : 0)}%`) })} value={money(summary.commissionAgorot / 100)} />
        {summary.avgPrepMinutes != null && <ViewMetric caption={c.merchantAvgPrep} value={fill(c.merchantBusyMinutes, { n: ltr(String(summary.avgPrepMinutes)) })} />}
      </Row>
    </PlateRow>
    {!!summary.topItems.length && <PlateRow pad>
      <Txt variant="title" header>{c.merchantTopItems}</Txt>
      {summary.topItems.map(item => <Row key={`${item.itemId ?? 'x'}-${item.nameEn}-${item.nameAr}`} gap={space[3]} style={{ justifyContent: 'space-between', paddingVertical: space[2] }}>
        <Txt variant="label" style={{ flex: 1 }}>{name(item)}</Txt>
        <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{qtyLabel(item.qtyMilli, item.byWeight, c)}</Txt>
        <Txt variant="label" style={{ fontVariant: ['tabular-nums'] }}>{money(item.revenueAgorot / 100)}</Txt>
      </Row>)}
    </PlateRow>}
  </Plate>;
}

function ViewMetric({ caption, value }: { caption: string; value: string }) {
  return <View style={{ flex: 1, minWidth: 120 }}>
    <Txt variant="caption">{caption}</Txt>
    <Txt variant="title" style={{ fontVariant: ['tabular-nums'], marginTop: space[1] }}>{value}</Txt>
  </View>;
}
