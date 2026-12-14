// Horizon 2 — Pillar 3: Wind-kit-native multi-rail checkout payment-method selector.
// Zero-friction in cash-only markets (e.g. Palestine today): renders `null` whenever fewer than 2 rails are active.
// Mounted end to end (Pillar 4) in booking (src/app/book.tsx) and Shop checkout (src/app/shop/cart.tsx): the chosen rail is
// persisted in the saved command (PendingBooking.payload / ShopDelivery), validated fail-closed by POST /api/orders
// (validateOrderPaymentRail), stored as orders.payment_method, and disclosed rail-accurately (cash keeps its cash-only terms).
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
