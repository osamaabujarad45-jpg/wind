import { Redirect } from 'expo-router';
import { View } from 'react-native';
import { api, useApi } from '../../api';
import { MerchantDaysOff, MerchantHours, MerchantPrep, MerchantControls, MerchantStatement, merchantStatus, useMerchantStatement } from '../../merchant-settings';
import { isolate, type Merchant } from '../../model';
import { PhotoField } from '../../photo-field';
import { useSession } from '../../session';
import { ShopCover } from '../../shop-pictures';
import { ErrorText, Header, Loading, Screen, Txt, useCopy } from '../../ui';
import { space } from '../../theme';
import { SkeletonCard, SkeletonList } from '../../wind-kit';

export default function ShopSettings() {
  const { me } = useSession();
  const { c, err } = useCopy();
  const shop = me?.accountProfile?.mode === 'shop';
  const { data, error, reload } = useApi<{ merchant: Merchant | null }>(shop ? '/merchant' : null);
  const merchant = data?.merchant;
  const statement = useMerchantStatement(!!merchant && merchant.status !== 'pending');
  if (!shop) return <Redirect href="/merchant" />;
  if (!merchant) return <Screen><Header title={c.merchantMode} />{error ? <Loading failed onRetry={reload} error={error} /> : <><SkeletonCard /><SkeletonList rows={3} decorative /></>}</Screen>;

  const canPause = merchant.status !== 'pending';
  return <Screen onRefresh={() => Promise.all([reload(), statement.reload()])}
    footer={canPause ? <MerchantControls merchant={merchant} reload={reload} pinned /> : undefined}>
    <Header title={isolate(merchant.name)} />
    {!!error && <ErrorText>{err(error)}</ErrorText>}
    <Txt variant="label" style={{ marginBottom: space[3] }}>{merchantStatus(merchant, c)}</Txt>
    <PhotoField photo={merchant.cover ?? null} label={c.merchantCover} height={168} onChange={async photo => { await api('/merchant/settings', { cover: photo }); await reload(); }}>
      <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}><ShopCover merchant={{ ...merchant, cover: undefined, open: true }} height={168} /></View>
    </PhotoField>
    <MerchantHours merchant={merchant} reload={reload} />
    <MerchantDaysOff merchant={merchant} reload={reload} />
    <MerchantPrep merchant={merchant} reload={reload} />
    {merchant.status !== 'pending' && <MerchantStatement {...statement} />}
  </Screen>;
}
