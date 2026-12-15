import { View } from 'react-native';
import { useApi } from '../api';
import { formatMoney } from '../format-money';
import { aloud, ltr } from '../model';
import { useFormat } from '../parts';
import { space } from '../theme';
import { Card, Empty, Header, Loading, Screen, Section, Txt, useCopy } from '../ui';
import { MoneyLine, SkeletonList } from '../wind-kit';
import type { WalletBalanceSummary, WalletCreditKind } from '../wallet-contract';

export default function Wallet() {
  const { c, language } = useCopy();
  const { date } = useFormat();
  const { data, error, reload } = useApi<WalletBalanceSummary>('/me/wallet');

  return <Screen onRefresh={reload}>
    <Header title={c.wallet} back />
    {!data ? (error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={3} />) : (() => {
      const format = (amount: number) =>
        formatMoney(amount, language, data.currency.symbol[language], { exponent: data.currency.exponent });
      const kindLabel: Record<WalletCreditKind, string> = {
        referral_reward: c.walletReferral,
        goodwill_credit: c.walletGoodwill,
        promo_credit: c.walletPromo,
      };
      const nextExpiry = data.nextExpiryAt != null ? `${c.walletExpires} ${date(data.nextExpiryAt)}` : undefined;
      return <>
        <Card>
          <Txt variant="caption">{c.walletAvailable}</Txt>
          <Txt variant="display" header accessibilityLabel={aloud(`${c.walletAvailable}: ${format(data.availableMajor)}`)}>
            {format(data.availableMajor)}
          </Txt>
          {nextExpiry && <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{nextExpiry}</Txt>}
        </Card>
        <Section title={c.walletCredits} />
        {data.credits.length === 0
          ? <Empty icon="wallet-outline" title={c.walletNoCredits} />
          : <View>
            {data.credits.map((credit, index) => {
              const caption = `${ltr(credit.code)} · ${c.walletExpires} ${date(credit.expiresAt)}`;
              return <View key={credit.code}>
                <MoneyLine label={kindLabel[credit.kind]} value={format(credit.amountMajor)} divider={index > 0} />
                <Txt variant="caption" style={{ paddingBottom: space[2], fontVariant: ['tabular-nums'] }}>{caption}</Txt>
              </View>;
            })}
          </View>}
      </>;
    })()}
  </Screen>;
}
