import { Redirect } from 'expo-router';
import { useApi } from '../../api';
import { MerchantDaysOff, MerchantHours, MerchantPrep, MerchantControls, MerchantStatement, merchantStatus, useMerchantStatement } from '../../merchant-settings';
import { isolate, type Merchant } from '../../model';
import { useSession } from '../../session';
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
  if (!merchant) return <Screen><Header title={c.merchantMode} />{error ? <Loading failed onRetry={reload} /> : <><SkeletonCard /><SkeletonList rows={3} decorative /></>}</Screen>;

  const canPause = merchant.status !== 'pending';
  return <Screen onRefresh={() => Promise.all([reload(), statement.reload()])}
    footer={canPause ? <MerchantControls merchant={merchant} reload={reload} pinned /> : undefined}>
    <Header title={isolate(merchant.name)} />
    {!!error && <ErrorText>{err(error)}</ErrorText>}
    <Txt variant="label" style={{ marginBottom: space[4] }}>{merchantStatus(merchant, c)}</Txt>
    <MerchantHours merchant={merchant} reload={reload} />
    <MerchantDaysOff merchant={merchant} reload={reload} />
    <MerchantPrep merchant={merchant} reload={reload} />
    {merchant.status !== 'pending' && <MerchantStatement {...statement} />}
  </Screen>;
}
