// The shop line's shared pieces: a shop's cover, an item's photo, the rail of shop kinds, what a shop costs and takes. A photo the shop took always wins; until there
// is one, drawn goods of its kind stand in for it, so no shop and no item is ever a blank row.
import { useTextScale } from './use-text-scale';
import { useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, useWindowDimensions, View, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';
import { API_URL } from './api';
import { Art, type ArtName } from './art';
import { aloud, isolate, ltr, type Merchant, type MerchantItem } from './model';
import { allDay, closesAt } from './shop-hours';
import { itemArt, kindOf } from './shop-art';
import { shopKinds, type ShopKind } from './shop-kinds';
import { radius, sizes, space } from './theme';
import { useTheme } from './theme-context';
import { wrapAbove } from './text-scale';
import { fill, Press, Rail, Row, Txt, useCopy } from './ui';

/** Where a photo lives. The server names it `/media/<hash>.jpg`; a form holds the bare file name until it is saved. */
export const mediaUrl = (photo: string) => `${API_URL}${photo.startsWith('/') ? '' : '/media/'}${photo}`;

/** A photo that fails to load leaves what stands behind it. */
export function MediaPhoto({ photo, style, label }: { photo: string; style?: StyleProp<ImageStyle>; label?: string }) {
  const [failed, setFailed] = useState('');
  if (failed === photo) return null;
  return <Image source={{ uri: mediaUrl(photo) }} resizeMode="cover" fadeDuration={160} onError={() => setFailed(photo)}
    accessible={!!label} accessibilityLabel={aloud(label)} {...(!label && { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' as const, 'aria-hidden': true })}
    {...(Platform.OS === 'web' && { loading: 'lazy' })} style={[StyleSheet.absoluteFill, { width: '100%', height: '100%' }, style]} />;
}

/** Keep each shop fact together. At large text a long price can take its own line below the label. */
export function ShopFacts({ shop }: { shop: Pick<Merchant, 'prepMinutes' | 'deliveryFeeAgorot' | 'minOrderAgorot'> }) {
  const { palette } = useTheme();
  const { c, money, row } = useCopy();
  const stacked = useTextScale() > wrapAbove;
  const facts = [
    { name: c.shopFactPrep, figure: fill(c.minutesShort, { m: shop.prepMinutes }), spoken: fill(c.shopPrepTime, { n: shop.prepMinutes }) },
    { name: c.shopFactDelivery, figure: money(shop.deliveryFeeAgorot / 100), spoken: fill(c.shopDeliveryFee, { r: money(shop.deliveryFeeAgorot / 100) }) },
    { name: c.shopFactMinimum, figure: money(shop.minOrderAgorot / 100), spoken: fill(c.shopMinimum, { r: money(shop.minOrderAgorot / 100) }) },
  ];
  // Text zoom can leave the browser scale unchanged. Measure the words before deciding how many facts fit.
  return <View style={stacked ? undefined : { flexDirection: row, flexWrap: 'wrap', rowGap: space[2] }}>
    {facts.map((fact, i) => <View key={fact.name} accessible accessibilityLabel={aloud(fact.spoken)}
      style={stacked ? { flexDirection: row, flexWrap: 'wrap', alignItems: 'baseline', columnGap: space[3] }
        : [{ flexGrow: 1, flexShrink: 0, flexBasis: 'auto', maxWidth: '100%', paddingHorizontal: space[3] }, i > 0 && (row === 'row' ? { borderLeftWidth: 1, borderLeftColor: palette.line } : { borderRightWidth: 1, borderRightColor: palette.line }),
          i === 0 && (row === 'row' ? { paddingLeft: 0 } : { paddingRight: 0 })]}>
      <Txt variant="micro">{fact.name}</Txt>
      <Txt variant="title" style={[{ fontVariant: ['tabular-nums'] }, stacked && { flexGrow: 1, maxWidth: '100%', textAlign: row === 'row' ? 'right' : 'left' }]}>{fact.figure}</Txt>
    </View>)}
  </View>;
}

/** Whether a shop takes orders now, in words, with when it stops. The dot only repeats the word. */
export function OpenSign({ shop }: { shop: Pick<Merchant, 'open' | 'hours'> }) {
  const { palette } = useTheme();
  const { c } = useCopy();
  const until = shop.open ? closesAt(shop) : null;
  return <Row gap={space[2]} style={{ flexShrink: 1 }}>
    <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: shop.open ? palette.olive : palette.field }} />
    <Txt variant="label" style={{ flexShrink: 1, color: shop.open ? palette.olive : palette.secondary, fontVariant: ['tabular-nums'] }}>
      {!shop.open ? c.shopClosed : until ? fill(c.shopOpenUntil, { t: ltr(until) }) : allDay(shop) ? c.shopOpenAllDay : c.shopOpen}</Txt>
  </Row>;
}

/** An item's square picture. */
export function ItemPicture({ item, kind, size, faded, style }: { item: Pick<MerchantItem, 'nameAr' | 'nameEn' | 'photo'>; kind: ShopKind; size: number; faded?: boolean; style?: StyleProp<ViewStyle> }) {
  const { palette, name } = useTheme();
  const { rtl } = useCopy();
  return <View style={[{ width: size, height: size, borderRadius: radius.md, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: palette.paper }, faded && { opacity: name === 'night' ? 0.45 : 0.55 }, style]}>
    <Art name={itemArt(item, kind)} size={Math.round(size * 0.82)} rtl={rtl} />
    {!!item.photo && <MediaPhoto photo={item.photo} />}
  </View>;
}

/** The striped cloth over an open shop's window, in the sign colour. A closed shop has rolled it up. */
export function ShopAwning({ stripes = 15, drop = 18 }: { stripes?: number; drop?: number }) {
  const { colors, name } = useTheme();
  const { row } = useCopy();
  const stripe = name === 'night' ? colors.onSignSoft : colors.onSign;
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: row, height: drop, overflow: 'hidden' }}>
    {/* each strip starts above the edge, so only its round hem shows */}
    {Array.from({ length: stripes }, (_, i) => <View key={i} style={{ flex: 1, height: drop * 2, marginTop: -drop, borderRadius: drop / 2, backgroundColor: i % 2 ? stripe : colors.sign }} />)}
  </View>;
}

/** The drawn goods of a kind of shop: its own object, then the next different things it usually sells. */
const goodsOf = (kind: ShopKind, count: number) => [...new Set<ArtName>([kind.art, ...kind.starterItems.map(item => item.art)])].slice(0, count);

/** The window of a shop: its own photo, or the usual goods of its kind on the counter, under the awning while it is open. */
export function ShopCover({ merchant, height, awning = true, style }: { merchant: Pick<Merchant, 'kind' | 'category' | 'cover' | 'open'>; height: number; awning?: boolean; style?: StyleProp<ViewStyle> }) {
  const { palette, colors } = useTheme();
  const { row, rtl } = useCopy();
  const goods = goodsOf(kindOf(merchant), 3), art = Math.round(Math.min(96, height * 0.66));
  return <View style={[{ height, overflow: 'hidden', backgroundColor: merchant.open ? colors.actionSoft : palette.muted }, style]}>
    <View style={{ flex: 1, justifyContent: 'flex-end', opacity: merchant.open ? 1 : 0.55 }}>
      <View style={{ flexDirection: row, justifyContent: 'space-evenly', alignItems: 'flex-end', marginBottom: -2 }}>
        {goods.map(name => <Art key={name} name={name} size={art} rtl={rtl} />)}
      </View>
      <View style={{ height: space[2], backgroundColor: palette.card, borderTopWidth: 2, borderTopColor: merchant.open ? colors.action : palette.dash }} />
    </View>
    {!!merchant.cover && <MediaPhoto photo={merchant.cover} style={!merchant.open && { opacity: 0.6 }} />}
    {awning && merchant.open && <View style={{ position: 'absolute', top: 0, left: 0, right: 0 }}><ShopAwning /></View>}
  </View>;
}

/** Pick a kind of shop by its picture. `null` is every kind. */
export function KindRail({ kinds, value, onChange, label }: { kinds: readonly ShopKind[]; value: string | null; onChange: (key: string | null) => void; label: string }) {
  const { c, language } = useCopy();
  return <View accessibilityRole="radiogroup" accessibilityLabel={aloud(label)} style={{ marginBottom: space[4] }}>
    <Rail contentStyle={{ gap: space[2], paddingVertical: space[1] }}>
      <KindTile art="basket" title={c.all} on={value === null} onPress={() => onChange(null)} />
      {kinds.map(kind => <KindTile key={kind.key} art={kind.art} title={language === 'ar' ? kind.nameAr : kind.nameEn} on={value === kind.key} onPress={() => onChange(kind.key)} />)}
    </Rail>
  </View>;
}
/** Every kind of shop, for the owner to say which one theirs is. */
export function KindGrid({ value, onChange, label }: { value: string; onChange: (kind: ShopKind) => void; label: string }) {
  const { colors, palette } = useTheme();
  const { language, row, rtl } = useCopy();
  const large = useTextScale() > wrapAbove, wide = useWindowDimensions().width < 360 || large; // two a row, so a name is never cut
  return <View accessibilityRole="radiogroup" accessibilityLabel={aloud(label)} style={[styles.grid, { flexDirection: row }]}>
    {shopKinds.map(kind => {
      const on = kind.key === value, title = language === 'ar' ? kind.nameAr : kind.nameEn;
      return <Press key={kind.key} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={title} onPress={() => onChange(kind)} containerStyle={[styles.cell, wide && { width: '50%' }]}
        style={[styles.tile, { backgroundColor: on ? colors.actionSoft : palette.card, borderColor: on ? colors.action : palette.field }]}>
        <Art name={kind.art} size={58} rtl={rtl} />
        <Txt variant={on ? 'label' : 'caption'} center numberOfLines={2} style={{ color: palette.ink }}>{isolate(title)}</Txt>
      </Press>;
    })}
  </View>;
}
function KindTile({ art, title, on, onPress }: { art: ArtName; title: string; on: boolean; onPress: () => void }) {
  const { colors, palette } = useTheme();
  const { rtl } = useCopy();
  return <Pressable accessibilityRole="radio" accessibilityState={{ checked: on }} aria-checked={on} accessibilityLabel={aloud(title)} onPress={onPress}
    style={({ pressed }) => [styles.kind, { backgroundColor: on ? colors.actionSoft : palette.card, borderColor: on ? colors.action : palette.field }, pressed && { opacity: 0.7 }]}>
    <Art name={art} size={44} rtl={rtl} />
    <Txt variant="micro" numberOfLines={2} style={{ textAlign: 'center', color: on ? colors.onActionSoft : palette.ink }}>{isolate(title)}</Txt>
  </Pressable>;
}

const styles = StyleSheet.create({
  kind: { minWidth: 84, maxWidth: 128, minHeight: sizes.touchMin, borderRadius: radius.lg, borderWidth: 2, alignItems: 'center', gap: 2, paddingHorizontal: space[2], paddingTop: space[2], paddingBottom: space[1] },
  grid: { flexWrap: 'wrap', marginHorizontal: -space[1], marginTop: space[1], marginBottom: space[3] },
  cell: { width: '33.333%', padding: space[1] },
  tile: { minHeight: 116, borderRadius: radius.lg, borderWidth: 2, alignItems: 'center', justifyContent: 'center', gap: space[1], padding: space[2] },
});
