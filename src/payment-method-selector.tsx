// Horizon 2 — Pillar 3: Wind-kit-native multi-rail checkout payment-method selector.
// Zero-friction in cash-only markets (e.g. Palestine today): renders `null` whenever fewer than 2 rails are active.
// Integration rule: mount only in a checkout flow whose persisted command, server validation, settlement authority,
// and payment disclosures honor every active rail end to end (never let a non-cash selection submit a cash-only order).
import { View } from 'react-native';
import {
  activePaymentRails,
  effectivePaymentRail,
  hasMultiplePaymentRails,
  type MarketPaymentMethods,
  type PaymentRailId,
} from './payment-rails';
import { space } from './theme';
import { Choices, Txt, useCopy } from './ui';

export function PaymentMethodSelector({
  paymentMethods,
  value,
  onChange,
  disabled = false,
}: {
  paymentMethods: MarketPaymentMethods;
  value: PaymentRailId | null;
  onChange: (rail: PaymentRailId) => void;
  disabled?: boolean;
}) {
  const { c, language } = useCopy();
  if (!hasMultiplePaymentRails(paymentMethods)) return null;
  const active = activePaymentRails(paymentMethods);
  const resolved = effectivePaymentRail(paymentMethods, value);
  if (!resolved) return null;

  return (
    <View style={{ gap: space[2], marginVertical: space[2] }}>
      <Txt variant="label">{c.paymentMethod}</Txt>
      <Choices
        label={c.paymentMethod}
        value={resolved}
        disabled={disabled}
        items={active.map(rail => ({ key: rail.id, label: rail.label[language] }))}
        onChange={onChange}
      />
    </View>
  );
}
