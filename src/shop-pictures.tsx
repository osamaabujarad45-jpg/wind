// The shop line's shared pieces: a shop's cover, an item's photo, the rail of shop kinds, what a shop costs and takes. A photo the shop took always wins; until there
// is one, a 3D object stands on the shop line's tint, so no shop and no item is ever a blank row.
import { useState } from 'react';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Image, Platform, Pressable, StyleSheet, View, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';
import { API_URL } from './api';
import { Art, type ArtName } from './art';
import { aloud, isolate, type Merchant, type MerchantItem } from './model';
import { itemArt, kindOf } from './shop-art';
import { shopKinds, type ShopKind } from './shop-kinds';
import { radius, sizes, space } from './theme';
import { useTheme } from './theme-context';
import { fill, iconSize, Press, Rail, Row, Txt, useCopy } from './ui';
import { Awning } from './wind-kit';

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

/** What it costs and takes to have a shop here. Each fact keeps its icon and its words together when the row wraps. */
export function ShopFacts({ shop }: { shop: Pick<Merchant, 'prepMinutes' | 'deliveryFeeAgorot' | 'minOrderAgorot'> }) {
  const { palette } = useTheme();
  const { c, money } = useCopy();
  const facts = [['time-outline', fill(c.shopPrepTime, { n: shop.prepMinutes })], ['bicycle-outline', fill(c.shopDeliveryFee, { r: money(shop.deliveryFeeAgorot / 100) })],
    ['basket-outline', fill(c.shopMinimum, { r: money(shop.minOrderAgorot / 100) })]] as const;
  return <Row style={{ flexWrap: 'wrap', columnGap: space[4], rowGap: space[1] }}>
    {facts.map(([icon, text]) => <Row key={icon} gap={space[1]}>
      <Ionicons name={icon} size={iconSize.sm} color={palette.secondary} />
      <Txt variant="label" style={{ flexShrink: 1, fontVariant: ['tabular-nums'] }}>{text}</Txt>
    </Row>)}
  </Row>;
}

/** An item's square picture. */
export function ItemPicture({ item, kind, size, faded, style }: { item: Pick<MerchantItem, 'nameAr' | 'nameEn' | 'photo'>; kind: ShopKind; size: number; faded?: boolean; style?: StyleProp<ViewStyle> }) {
  const { lines, name } = useTheme();
  const { rtl } = useCopy();
  return <View style={[{ width: size, height: size, borderRadius: size > 60 ? radius.lg : radius.md, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: lines.shop.tint }, faded && { opacity: name === 'night' ? 0.45 : 0.55 }, style]}>
    <Art name={itemArt(item, kind)} size={Math.round(size * 0.78)} rtl={rtl} />
    {!!item.photo && <MediaPhoto photo={item.photo} />}
  </View>;
}

/** The top of a shop: its own photo, or its kind's object under the shop's awning. */
export function ShopCover({ merchant, height, awning = true, style }: { merchant: Pick<Merchant, 'kind' | 'category' | 'cover' | 'open'>; height: number; awning?: boolean; style?: StyleProp<ViewStyle> }) {
  const { lines, palette } = useTheme();
  const { rtl } = useCopy();
  return <View style={[{ height, overflow: 'hidden', backgroundColor: merchant.open ? lines.shop.tint : palette.muted }, style]}>
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end', opacity: merchant.open ? 1 : 0.6 }}><Art name={kindOf(merchant).art} size={Math.round(height * 0.74)} rtl={rtl} /></View>
    {!!merchant.cover && <MediaPhoto photo={merchant.cover} style={!merchant.open && { opacity: 0.6 }} />}
    {awning && !merchant.cover && <View style={{ position: 'absolute', top: 0, left: 0, right: 0 }}><Awning open={merchant.open} stripes={11} drop={Math.round(height * 0.17)} /></View>}
  </View>;
}

/** Pick a kind of shop by its picture. `null` is every kind. */
export function KindRail({ kinds, value, onChange, label }: { kinds: readonly ShopKind[]; value: string | null; onChange: (key: string | null) => void; label: string }) {
  const { c, language } = useCopy();
  return <View accessibilityRole="radiogroup" accessibilityLabel={aloud(label)} style={{ marginBottom: space[4] }}>
    <Rail contentStyle={{ gap: space[1], paddingVertical: space[1] }}>
      <KindDisc art="basket" title={c.all} on={value === null} onPress={() => onChange(null)} />
      {kinds.map(kind => <KindDisc key={kind.key} art={kind.art} title={language === 'ar' ? kind.nameAr : kind.nameEn} on={value === kind.key} onPress={() => onChange(kind.key)} />)}
    </Rail>
  </View>;
}
/** Every kind of shop, for the owner to say which one theirs is. */
export function KindGrid({ value, onChange, label }: { value: string; onChange: (kind: ShopKind) => void; label: string }) {
  const { colors, palette, lines } = useTheme();
  const { language, row, rtl } = useCopy();
  return <View accessibilityRole="radiogroup" accessibilityLabel={aloud(label)} style={[styles.grid, { flexDirection: row }]}>
    {shopKinds.map(kind => {
      const on = kind.key === value, title = language === 'ar' ? kind.nameAr : kind.nameEn;
      return <Press key={kind.key} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={title} onPress={() => onChange(kind)} containerStyle={styles.cell}
        style={[styles.tile, { backgroundColor: on ? palette.card : lines.shop.tint, borderColor: on ? colors.action : 'transparent' }]}>
        <Art name={kind.art} size={58} rtl={rtl} />
        <Txt variant={on ? 'label' : 'caption'} center numberOfLines={2} style={{ color: palette.ink }}>{isolate(title)}</Txt>
      </Press>;
    })}
  </View>;
}
function KindDisc({ art, title, on, onPress }: { art: ArtName; title: string; on: boolean; onPress: () => void }) {
  const { colors, palette, lines } = useTheme();
  const { rtl } = useCopy();
  return <Pressable accessibilityRole="radio" accessibilityState={{ checked: on }} aria-checked={on} accessibilityLabel={aloud(title)} onPress={onPress}
    style={({ pressed }) => [styles.disc, pressed && { opacity: 0.7 }]}>
    <View style={[styles.discGround, { backgroundColor: on ? palette.card : lines.shop.tint, borderColor: on ? colors.action : 'transparent' }]}><Art name={art} size={50} rtl={rtl} /></View>
    <Txt variant={on ? 'label' : 'caption'} numberOfLines={2} style={{ textAlign: 'center', color: on ? palette.ink : palette.secondary }}>{isolate(title)}</Txt>
  </Pressable>;
}

const styles = StyleSheet.create({
  disc: { width: 84, minHeight: sizes.touchMin, alignItems: 'center', gap: space[1] },
  grid: { flexWrap: 'wrap', marginHorizontal: -space[1], marginTop: space[1], marginBottom: space[3] },
  cell: { width: '33.333%', padding: space[1] },
  tile: { minHeight: 116, borderRadius: radius.lg, borderWidth: 2, alignItems: 'center', justifyContent: 'center', gap: space[1], padding: space[2] },
  discGround: { width: 68, height: 68, borderRadius: 34, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
});
