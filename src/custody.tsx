// SHIP-10: who has held a parcel, and when, for the sender and support. Fetched only when opened: it is history, not live state.
import { useState } from 'react';
import { View } from 'react-native';
import { useApi } from './api';
import { isolate } from './model';
import { useFormat } from './parts';
import { PlateRow } from './order-plates';
import { fill, ListRow, Loading, Row, Txt, useCopy } from './ui';
import { space } from './theme';
import { useTheme } from './theme-context';

type Step = { at: number; kind: string; by: 'sender' | 'driver' | 'support'; reason?: string; driver?: string; until?: number; attempt?: number };

export function CustodyChain({ orderId }: { orderId: number }) {
  const { c } = useCopy();
  const [open, setOpen] = useState(false);
  return <PlateRow>
    <ListRow label={open ? c.custodyTitle : c.custodyShow} icon="swap-horizontal-outline" expanded={open} onPress={() => setOpen(value => !value)} />
    {open && <View style={{ paddingHorizontal: space[4], paddingBottom: space[4] }}><Steps orderId={orderId} /></View>}
  </PlateRow>;
}

function Steps({ orderId }: { orderId: number }) {
  const { palette } = useTheme();
  const { c } = useCopy();
  const { time } = useFormat();
  const { data, error, reload } = useApi<{ steps: Step[] }>(`/orders/${orderId}/custody`);
  if (!data) return <Loading failed={!!error} onRetry={reload} error={error} />;
  const words = c as Record<string, string | undefined>;
  return <View style={{ gap: 10 }}>
    {data.steps.map((s, i) => {
      // An unknown kind or reason from a newer server still shows as a dated step instead of a raw code.
      const what = words[`custody_${s.kind}`] ?? c.custodyStep;
      const why = s.reason ? words[`reason_${s.reason}`] ?? words[`pickup_${s.reason}`] ?? words[`custodyDecision_${s.reason}`] : undefined;
      return <Row key={`${s.at}-${i}`} gap={10} style={{ alignItems: 'flex-start' }}>
        <View style={{ width: 10, height: 10, borderRadius: 5, marginTop: 7, backgroundColor: i === data.steps.length - 1 ? palette.forest : 'transparent', borderWidth: 2, borderColor: i === data.steps.length - 1 ? palette.forest : palette.field }} />
        <View style={{ flex: 1 }}>
          <Txt variant="label">{s.driver ? `${what} · ${isolate(s.driver)}` : what}</Txt>
          {!!why && <Txt variant="caption">{s.attempt ? fill(c.custodyAttempt, { n: String(s.attempt) }) : why}</Txt>}
          {s.until != null && <Txt variant="caption">{fill(c.officeUntil, { t: time(s.until) })}</Txt>}
          <Txt variant="micro">{`${time(s.at)} · ${c[`custodyBy_${s.by}`]}`}</Txt>
        </View>
      </Row>;
    })}
  </View>;
}
