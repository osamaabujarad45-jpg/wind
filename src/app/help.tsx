// Help & support: FAQ, contact, privacy. Open to everyone, signed in or not (store requirement).
// /help?topic=password opens that answer directly (linked from "Forgot password?" on sign-in).
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { api, privacyUrl, SUPPORT_URL } from '../api';
import { apiSessionRevision, apiSessionSigningOut, subscribeApiSessionRevision } from '../api-client';
import { ltr, orderCode, type Order } from '../model';
import { useFormat } from '../parts';
import { InstallLink } from '../install-link';
import { useSession } from '../session';
import { Button, ErrorText, Header, ListGroup, ListRow, Press, Row, Screen, Txt, useCopy } from '../ui';
import { useTheme } from '../theme-context';

const topics = ['price', 'code', 'recipient', 'cancel', 'pay', 'password', 'driver', 'delete'] as const;
type Topic = typeof topics[number];

export default function Help() {
  const { palette } = useTheme();
  const { topic, order } = useLocalSearchParams<{ topic?: string; order?: string }>();
  const { c, language } = useCopy();
  const { me, ready, signingOut } = useSession();
  // a customer's own account is never a driver's (each role signs up apart), so 'when is a driver account activated' was not their question
  const shown = me?.user.role === 'customer' ? topics.filter(t => t !== 'driver') : topics;
  // A topic the reader may not see (the driver question for a customer) opens nothing.
  const [open, setOpen] = useState<Topic | null>(topics.includes(topic as Topic) && (shown as readonly Topic[]).includes(topic as Topic) ? topic as Topic : null);
  const rawParamOrder = typeof order === 'string' && /^W-\d+$/.test(order) ? order : undefined;
  const ownOrders = me?.user.role === 'customer' || me?.user.role === 'driver';
  const sessionRev = useSyncExternalStore(subscribeApiSessionRevision, apiSessionRevision, apiSessionRevision);
  const apiSigningOut = useSyncExternalStore(subscribeApiSessionRevision, apiSessionSigningOut, apiSessionSigningOut);
  const canUseSession = ready && !signingOut && !apiSigningOut && !!me;
  const canReadOrders = canUseSession && ownOrders;
  // Bind any route-provided ?order=W-xxx receipt to the session revision active when Help mounted,
  // and hide/clear it whenever signed out, signing out, or after any session revision change.
  const [paramSessionRev, setParamSessionRev] = useState<number | null>(() => (rawParamOrder ? sessionRev : null));
  const paramOrderRef = rawParamOrder && canUseSession && paramSessionRev === sessionRev ? rawParamOrder : undefined;
  // Keep a receipt picked from "Your last order" in session-scoped state rather than the route param,
  // and clear it on any session or identity change (including sign-out and re-sign-in as the same user).
  const [pickedOrder, setPickedOrder] = useState<{ sessionRev: number; userId: number; role: 'customer' | 'driver'; code: string } | null>(null);
  const pickedOrderRef = pickedOrder && canReadOrders && pickedOrder.sessionRev === sessionRev && pickedOrder.userId === me.user.id && pickedOrder.role === me.user.role ? pickedOrder.code : undefined;
  const orderRef = paramOrderRef ?? pickedOrderRef;
  // The email answer is only true where the server can send a reset; until it says so, give the support path, which always works.
  const [resetOptions, setResetOptions] = useState<{ emailReset?: boolean; emailResetLinkProof?: boolean; supportUrl?: string }>({});
  useEffect(() => {
    let active = true;
    void api<typeof resetOptions>('/auth/options').then(options => { if (active) setResetOptions(options); }).catch(() => {});
    return () => { active = false; };
  }, []);
  // Most questions are about the person's own last order (design system 3.2, HelpCenter): offer it first, so the support
  // message carries its receipt number. Customers and captains only; an admin's order list is everyone's.
  const [latest, setLatest] = useState<{ sessionRev: number; userId: number; role: 'customer' | 'driver'; order: Pick<Order, 'id' | 'service' | 'createdAt'> } | null>(null);
  const { date } = useFormat();
  useEffect(() => subscribeApiSessionRevision(() => {
    setParamSessionRev(null);
    setPickedOrder(null);
    setLatest(null);
  }), []);
  useEffect(() => {
    if (!canReadOrders || orderRef) return;
    let active = true;
    const userId = me.user.id;
    const role = me.user.role;
    if (role !== 'customer' && role !== 'driver') return;
    void api<Order[]>('/orders').then(list => {
      if (active && !apiSessionSigningOut() && apiSessionRevision() === sessionRev) {
        setLatest(list[0] ? { sessionRev, userId, role, order: list[0] } : null);
      }
    }).catch(() => {});
    return () => { active = false; };
  }, [canReadOrders, me, orderRef, sessionRev]);
  const currentLatest = latest && canReadOrders && latest.sessionRev === sessionRev && latest.userId === me.user.id && latest.role === me.user.role ? latest.order : null;
  const passwordAnswer = resetOptions.emailResetLinkProof ? c.a_password : resetOptions.emailReset ? c.a_password_code : c.a_password_support;

  // A link that will not open (no mail or WhatsApp app, a blocked browser) says so instead of a dead tap.
  const [linkFailed, setLinkFailed] = useState(false);
  const openLink = (url: string) => { setLinkFailed(false); void Linking.openURL(url).catch(() => setLinkFailed(true)); };
  const supportUrl = SUPPORT_URL ?? resetOptions.supportUrl ?? null; // a build without its own contact uses the server's
  const contact = supportUrl && (() => openLink(orderRef && supportUrl.startsWith('https://wa.me/')
    ? `${supportUrl}?text=${encodeURIComponent(`${c.brand} · ${orderRef}`)}` : supportUrl));
  const contactIcon = supportUrl?.startsWith('mailto:') ? 'mail-outline' : supportUrl?.startsWith('tel:') ? 'call-outline' : 'chatbubble-outline';
  const footer = canUseSession ? <Button title={c.supportMessage} icon="chatbubbles-outline"
    onPress={() => router.push({ pathname: '/support', params: orderRef ? { order: String(Number(orderRef.slice(2))) } : {} })} />
    : contact ? <><ErrorText>{linkFailed ? c.err_link_open_failed : undefined}</ErrorText><Button title={c.support} icon={contactIcon} onPress={contact} /></> : undefined;
  return <Screen footer={footer}>
    <Header title={c.help} back />
    {orderRef && <Txt variant="caption" style={{ marginBottom: 8 }}>{c.receiptNo}: {ltr(orderRef)}</Txt>}
    {!orderRef && currentLatest && <ListGroup bare>
      <ListRow icon="receipt-outline" label={c.helpLastOrder} below
        value={`${c[currentLatest.service]} · ${ltr(orderCode(currentLatest.id))} · ${date(currentLatest.createdAt)}`}
        onPress={() => { if (canReadOrders && (me.user.role === 'customer' || me.user.role === 'driver')) setPickedOrder({ sessionRev, userId: me.user.id, role: me.user.role, code: orderCode(currentLatest.id) }); }} />
    </ListGroup>}

    <Txt variant="label" header style={{ marginVertical: 12 }}>{c.faq}</Txt>
    <View style={{ borderTopColor: palette.line, borderTopWidth: StyleSheet.hairlineWidth, marginBottom: 20 }}>
      {shown.map((key, i) => {
        const expanded = open === key;
        return <View key={key} style={i < shown.length - 1 && { borderBottomColor: palette.line, borderBottomWidth: StyleSheet.hairlineWidth }}>
          <Press accessibilityState={{ expanded }} accessibilityLabel={c[`q_${key}`]}
            onPress={() => setOpen(expanded ? null : key)}>
            <Row gap={12} style={{ minHeight: 52, paddingVertical: 8 }}>
              <Txt variant="title" style={{ flex: 1 }}>{c[`q_${key}`]}</Txt>
              <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={palette.forest} />
            </Row>
          </Press>
          {expanded && <View style={{ paddingBottom: 14 }}>
            <Txt>{key === 'password' ? passwordAnswer : c[`a_${key}`]}</Txt>
          </View>}
        </View>;
      })}
    </View>

    {!contact && <Txt variant="caption" style={{ marginBottom: 8 }}>{c.noSupportLine}</Txt>}
    <ListGroup bare>
      {canUseSession && contact && <ListRow label={c.support} multiline icon={contactIcon} onPress={contact} />}
      {SUPPORT_URL?.startsWith('https://wa.me/') && <ListRow label={c.sendFeedback} multiline icon="create-outline"
        onPress={() => openLink(`${SUPPORT_URL}?text=${encodeURIComponent(c.feedbackMessage)}`)} />}
      <ListRow label={c.privacy} icon="shield-checkmark-outline" onPress={() => openLink(privacyUrl(language))} />
      <ListRow label={c.appTour} icon="compass-outline" onPress={() => router.push('/tour')} />
    </ListGroup>
    {(canUseSession || !contact) && <ErrorText>{linkFailed ? c.err_link_open_failed : undefined}</ErrorText>}{/* else it sits above the footer's Support */}
    <InstallLink />
  </Screen>;
}
