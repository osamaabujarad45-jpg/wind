import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { api, useApi } from '../../api';
import { MerchantDaysOff, MerchantHours, MerchantPrep, MerchantControls, MerchantStatement, merchantStatus, useMerchantStatement } from '../../merchant-settings';
import { PayoutSummary } from '../../merchant-payout-fields';
import { MerchantInsights } from '../../merchant-insights';
import { isolate, ltr, type Merchant } from '../../model';
import { PhotoField } from '../../photo-field';
import { useSession } from '../../session';
import { ShopCover } from '../../shop-pictures';
import { ErrorText, Header, ListRow, Loading, Row, Screen, Txt, useCopy } from '../../ui';
import { CaptainDisclosure } from '../../captain-disclosure';
import { Plate, PlateRow } from '../../order-plates';
import { space } from '../../theme';
import { useTheme } from '../../theme-context';
import { SignPanel, SkeletonCard, SkeletonList } from '../../wind-kit';

export default function ShopSettings() {
  const { me } = useSession();
  const { c, err } = useCopy();
  const { palette } = useTheme();
  const shop = me?.accountProfile?.mode === 'shop';
  const { data, error, reload, setData } = useApi<{ merchant: Merchant | null }>(shop ? '/merchant' : null);
  const merchant = data?.merchant;
  const catalogue = useApi<{ items: { id: number; available: boolean }[] }>(merchant ? '/merchant/catalogue' : null);
  const statement = useMerchantStatement(!!merchant && merchant.status !== 'pending');
  const [open, setOpen] = useState({ hours: false, days: false, prep: false, photo: false });
  const [now] = useState(() => Date.now());
  const toggle = (key: keyof typeof open) => setOpen(value => ({ ...value, [key]: !value[key] }));
  if (!shop) return <Redirect href="/merchant" />;
  if (!merchant) return <Screen><Header title={c.merchantMode} />{error ? <Loading failed onRetry={reload} error={error} /> : <><SkeletonCard /><SkeletonList rows={3} decorative /></>}</Screen>;

  const canPause = merchant.status !== 'pending';
  const missing = [
    !merchant.licenceNo || (merchant.licenceExpiresAt ?? 0) <= now ? { label: c.merchantLicence, path: '/merchant', icon: 'document-text-outline' as const } : null,
    !merchant.hours.length ? { label: c.merchantHours, path: '/merchant/shop', icon: 'time-outline' as const } : null,
    !(catalogue.data?.items ?? []).some(item => item.available) ? { label: c.merchantCatalogue, path: '/merchant/catalogue', icon: 'pricetags-outline' as const } : null,
  ].filter(Boolean) as { label: string; path: string; icon: 'document-text-outline' | 'time-outline' | 'pricetags-outline' }[];
  const isLive = !merchant.rejectedAt && merchant.status === 'active' && (merchant.publishedAt != null || missing.length === 0);
  return <Screen onRefresh={() => Promise.all([reload(), statement.reload()])}
    footer={canPause ? <MerchantControls merchant={merchant} reload={reload} pinned /> : undefined}>
    <Header title={isolate(merchant.name)} />
    {!!error && <ErrorText>{err(error)}</ErrorText>}
      <SignPanel style={{ marginBottom: space[4] }}>
       <Txt variant="h1" header>{merchantStatus(merchant, c)}</Txt>
       {merchant.rejectedAt ? <><Txt>{merchant.rejectReason ?? ''}</Txt><ListRow icon="refresh-outline" label={c.merchantResubmit} onPress={() => router.push('/merchant')} /></>
         : isLive ? <Row gap={space[2]}><View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: palette.olive }} /><Txt variant="title">{c.merchantLiveNow}</Txt></Row>
           : <><Txt variant="title" style={{ marginBottom: space[2] }}>{c.merchantGoLive}</Txt>{missing.map(item => <ListRow key={item.path} icon={item.icon} label={item.label} onPress={() => router.push(item.path as never)} />)}</>}
      </SignPanel>
    {merchant.status !== 'pending' && <MerchantInsights />}
    <Plate>
      <MerchantHours merchant={merchant} reload={reload} onSaved={setData} open={open.hours} onToggle={() => toggle('hours')} />
      <MerchantDaysOff merchant={merchant} reload={reload} open={open.days} onToggle={() => toggle('days')} />
      <MerchantPrep merchant={merchant} reload={reload} open={open.prep} onToggle={() => toggle('prep')} />
      <PlateRow style={{ paddingHorizontal: space[4] }}>
        <CaptainDisclosure icon="camera-outline" label={c.merchantCover} expanded={open.photo} onPress={() => toggle('photo')} />
        <View style={open.photo ? undefined : { display: 'none' }}><PhotoField photo={merchant.cover ?? null} label={c.merchantCover} height={168} onChange={async photo => { await api('/merchant/settings', { cover: photo }); await reload(); }}>
          <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}><ShopCover merchant={{ ...merchant, cover: undefined, open: true }} height={168} /></View>
        </PhotoField></View>
      </PlateRow>
      <PlateRow pad><Txt variant="label">{c.merchantPayoutMethod}</Txt><PayoutSummary merchant={merchant} /></PlateRow>
    </Plate>
    <MerchantTerms merchant={merchant} />
    {merchant.status !== 'pending' && <Plate><MerchantStatement {...statement} /></Plate>}
  </Screen>;
}

function MerchantTerms({ merchant }: { merchant: Merchant }) {
  const { c, money } = useCopy();
  const terms = [
    { label: c.adminShopMin, value: money(merchant.minOrderAgorot / 100) },
    { label: c.adminShopFee, value: money(merchant.deliveryFeeAgorot / 100) },
  ];
  if (merchant.serviceFeeAgorot > 0) terms.push({ label: c.adminShopService, value: money(merchant.serviceFeeAgorot / 100) });
  if (merchant.commissionBps !== undefined) terms.push({ label: c.adminShopCommission, value: ltr(`${merchant.commissionBps / 100}%`) });
  return <Plate><PlateRow pad>
    <Txt variant="title" header>{c.adminShopTerms}</Txt>
    {terms.map(({ label, value }) => <Row key={label} gap={space[3]} style={{ justifyContent: 'space-between', flexWrap: 'wrap', marginTop: space[2] }}>
      <Txt variant="caption" style={{ flexShrink: 1 }}>{label.replace(/ \([₪%]\)$/, '')}</Txt>
      <Txt variant="label" style={{ fontVariant: ['tabular-nums'] }}>{value}</Txt>
    </Row>)}
  </PlateRow></Plate>;
}
