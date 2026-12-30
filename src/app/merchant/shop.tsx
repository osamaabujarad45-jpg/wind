import { Redirect } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { api, useApi } from '../../api';
import { MerchantDaysOff, MerchantHours, MerchantPrep, MerchantControls, MerchantStatement, merchantStatus, useMerchantStatement } from '../../merchant-settings';
import { isolate, ltr, type Merchant } from '../../model';
import { PhotoField } from '../../photo-field';
import { useSession } from '../../session';
import { ShopCover } from '../../shop-pictures';
import { ErrorText, Header, Loading, Row, Screen, Txt, useCopy } from '../../ui';
import { CaptainDisclosure } from '../../captain-disclosure';
import { Plate, PlateRow } from '../../order-plates';
import { space } from '../../theme';
import { SkeletonCard, SkeletonList } from '../../wind-kit';

export default function ShopSettings() {
  const { me } = useSession();
  const { c, err, money } = useCopy();
  const shop = me?.accountProfile?.mode === 'shop';
  const { data, error, reload } = useApi<{ merchant: Merchant | null }>(shop ? '/merchant' : null);
  const merchant = data?.merchant;
  const statement = useMerchantStatement(!!merchant && merchant.status !== 'pending');
  const [open, setOpen] = useState({ hours: false, days: false, prep: false, photo: false });
  const toggle = (key: keyof typeof open) => setOpen(value => ({ ...value, [key]: !value[key] }));
  if (!shop) return <Redirect href="/merchant" />;
  if (!merchant) return <Screen><Header title={c.merchantMode} />{error ? <Loading failed onRetry={reload} error={error} /> : <><SkeletonCard /><SkeletonList rows={3} decorative /></>}</Screen>;

  const canPause = merchant.status !== 'pending';
  return <Screen onRefresh={() => Promise.all([reload(), statement.reload()])}
    footer={canPause ? <MerchantControls merchant={merchant} reload={reload} pinned /> : undefined}>
    <Header title={isolate(merchant.name)} subtitle={merchantStatus(merchant, c)} />
    {!!error && <ErrorText>{err(error)}</ErrorText>}
    <Plate>
      <MerchantHours merchant={merchant} reload={reload} open={open.hours} onToggle={() => toggle('hours')} />
      <MerchantDaysOff merchant={merchant} reload={reload} open={open.days} onToggle={() => toggle('days')} />
      <MerchantPrep merchant={merchant} reload={reload} open={open.prep} onToggle={() => toggle('prep')} />
      <PlateRow style={{ paddingHorizontal: space[4] }}>
        <CaptainDisclosure icon="camera-outline" label={c.merchantCover} expanded={open.photo} onPress={() => toggle('photo')} />
        <View style={open.photo ? undefined : { display: 'none' }}><PhotoField photo={merchant.cover ?? null} label={c.merchantCover} height={168} onChange={async photo => { await api('/merchant/settings', { cover: photo }); await reload(); }}>
          <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}><ShopCover merchant={{ ...merchant, cover: undefined, open: true }} height={168} /></View>
        </PhotoField></View>
      </PlateRow>
    </Plate>
    {/* What Wind set for this shop and takes from its orders: only support saw it, though it decides every amount below. */}
    <Plate><PlateRow pad>
      <Txt variant="title" header>{c.adminShopTerms}</Txt>
      {([[c.adminShopMin, money(merchant.minOrderAgorot / 100)], [c.adminShopFee, money(merchant.deliveryFeeAgorot / 100)],
        ...(merchant.serviceFeeAgorot > 0 ? [[c.adminShopService, money(merchant.serviceFeeAgorot / 100)]] : []),
        ...(merchant.commissionBps !== undefined ? [[c.adminShopCommission, ltr(`${merchant.commissionBps / 100}%`)]] : []),
      ] as [string, string][]).map(([label, value]) => <Row key={label} gap={space[3]} style={{ justifyContent: 'space-between', flexWrap: 'wrap', marginTop: space[2] }}>
        <Txt variant="caption" style={{ flexShrink: 1 }}>{label.replace(/ \([₪%]\)$/, '')}</Txt>
        <Txt variant="label" style={{ fontVariant: ['tabular-nums'] }}>{value}</Txt>
      </Row>)}
    </PlateRow></Plate>
    {merchant.status !== 'pending' && <Plate><MerchantStatement {...statement} /></Plate>}
  </Screen>;
}
