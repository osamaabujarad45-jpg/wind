import { router } from 'expo-router';
import { View } from 'react-native';
import { useApi } from '../api';
import { formatMoney } from '../format-money';
import { aloud, ltr } from '../model';
import { useFormat } from '../parts';
import { radius, space } from '../theme';
import { useTheme } from '../theme-context';
import { Button, Empty, Header, Loading, Screen, Section, Txt, useCopy } from '../ui';
import { MoneyLine, SignPanel, SkeletonList } from '../wind-kit';
import type { WalletBalanceSummary, WalletCreditKind } from '../wallet-contract';

export default function Wallet() {
  const { colors, palette, shadow } = useTheme();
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
        <SignPanel style={{ marginBottom: space[6], gap: 0 }}>
          <Txt variant="label" style={{ color: colors.onSignSoft }}>{c.walletAvailable}</Txt>
          <Txt variant="display" header style={{ color: colors.onSign }} accessibilityLabel={aloud(`${c.walletAvailable}: ${format(data.availableMajor)}`)}>
            {format(data.availableMajor)}
          </Txt>
          {nextExpiry && <Txt variant="caption" style={{ color: colors.onSignSoft, fontVariant: ['tabular-nums'] }}>{nextExpiry}</Txt>}
        </SignPanel>
        <Section title={c.walletCredits} />
        {data.credits.length === 0
          ? <Empty icon="wallet-outline" title={c.walletNoCredits} action={<Button title={c.home} variant="soft" onPress={() => router.navigate('/')} />} />
          : <View style={[{ backgroundColor: palette.card, borderRadius: radius.lg, paddingHorizontal: space[4], paddingTop: space[2] }, shadow]}>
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
