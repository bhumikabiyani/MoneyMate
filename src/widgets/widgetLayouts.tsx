import React from 'react';
import { FlexWidget, SvgWidget, TextWidget, type WidgetInfo } from 'react-native-android-widget';
import { appLink } from '../navigation/deepLinks';
import type { WidgetBalance } from '../services/widgetAccess';
import { brand, fontFamily, palettes, type Palette } from '../theme/tokens';

type Hex = `#${string}`;
/** The widget size in dp, as reported by the launcher. */
export type Size = Partial<Pick<WidgetInfo, 'width' | 'height'>>;
export type Layout = { colors: Palette; size?: Size };

/** Below this width the button is a "+" only. */
export const WIDE = 280;
export const hex = (color: string) => color as Hex;
export const widthOf = (size?: Size) => size?.width || 350;
const isShort = (size?: Size) => !!size?.height && size.height < 120;

/** Draws both schemes: the launcher shows the one matching the phone's setting. */
export const both = (draw: (colors: Palette) => React.JSX.Element) => ({ light: draw(palettes.light), dark: draw(palettes.dark) });
export const pausedWidget = (size?: Size) => both((colors) => <WidgetPausedLayout colors={colors} size={size} />);
export const balanceWidget = (data: WidgetBalance, size?: Size) =>
  both((colors) => <WidgetBalanceLayout data={data} colors={colors} size={size} />);

export const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108"><rect width="108" height="108" rx="33" fill="${brand.teal}"/>`
  + `<g transform="translate(19.5 16) scale(0.69)" fill="none" stroke-width="12" stroke-linecap="round" stroke-linejoin="round">`
  + `<path d="M22 88V48L50 74" stroke="${brand.ivory}"/><path d="M50 74L78 48V88" stroke="${brand.aqua}"/></g>`
  + `<g transform="translate(19.5 16) scale(0.69)"><circle cx="22" cy="26" r="10" fill="${brand.ivory}"/>`
  + `<circle cx="78" cy="26" r="10" fill="${brand.aqua}"/><circle cx="50" cy="74" r="7" fill="${brand.gold}"/></g></svg>`;
export const line = (path: string, color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${path}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
export const PLUS = 'M12 5V19M5 12H19';
const IN = 'M17 7L7 17M7 9V17H15';
const OUT = 'M7 17L17 7M9 7H17V15';

/** Paise are shown only when there are some. */
export const inr = (value: number) =>
  `₹${value.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })}`;

/** Largest size up to `max` at which the whole amount fits: money is never cut off. */
const fit = (text: string, max: number, width: number) => Math.max(10, Math.min(max, Math.floor(width / (text.length * 0.62))));

function Frame({ colors, size, children, open }: Layout & { children: React.ReactNode; open?: boolean }) {
  const padding = isShort(size) ? 12 : 16;
  return <FlexWidget {...(open ? { clickAction: 'OPEN_APP' } : {})} style={{
    width: 'match_parent', height: 'match_parent', flexDirection: 'column', justifyContent: 'space-between', padding,
    backgroundColor: hex(colors.canvas), borderRadius: 24, borderWidth: 1, borderColor: hex(colors.line),
  }}>{children}</FlexWidget>;
}

function Heading({ colors, title, subtitle, uri }: { colors: Palette; title: string; subtitle: string; uri?: string }) {
  return <FlexWidget {...(uri ? { clickAction: 'OPEN_URI', clickActionData: { uri }, accessibilityLabel: `Open ${title}` } : {})}
    style={{ width: 'match_parent', flexDirection: 'row', alignItems: 'center' }}>
    <SvgWidget svg={MARK} style={{ width: 36, height: 36, marginRight: 10 }} />
    <FlexWidget style={{ flex: 1, flexDirection: 'column' }}>
      <TextWidget text={title} maxLines={1} truncate="END" style={{ fontSize: 15, fontFamily: fontFamily.bold, color: hex(colors.ink) }} />
      <TextWidget text={subtitle} maxLines={1} truncate="END" style={{ fontSize: 12, fontFamily: fontFamily.medium, color: hex(colors.muted) }} />
    </FlexWidget>
  </FlexWidget>;
}

export function WidgetPausedLayout({ colors, size }: Layout) {
  return <Frame colors={colors} size={size} open>
    <Heading colors={colors} title="MoneyMate" subtitle="Open the app to see your spending" />
    <FlexWidget style={{
      width: 'match_parent', height: 44, justifyContent: 'center', alignItems: 'center',
      backgroundColor: hex(colors.primary), borderRadius: 16,
    }}>
      <TextWidget text="Open MoneyMate" maxLines={1} allowFontScaling={false}
        style={{ fontSize: 14, fontFamily: fontFamily.bold, color: hex(colors.onPrimary) }} />
    </FlexWidget>
  </Frame>;
}

export function WidgetBalanceLayout({ data: { space, balance }, colors, size }: Layout & { data: WidgetBalance }) {
  const wide = widthOf(size) >= WIDE;
  const personal = space.type === 'personal';
  const tone = hex(balance > 0 ? colors.owed : colors.owe);
  const amount = inr(Math.abs(balance));
  const buttonHeight = isShort(size) ? 44 : 48;
  const room = widthOf(size) - 32 - (wide ? 148 : 48) - 8;
  const message = personal ? (wide ? 'Spent something?' : '') : 'All settled';
  return <Frame colors={colors} size={size}>
    <Heading colors={colors} title={space.name} subtitle={personal ? 'Only you' : 'Shared space'} uri={appLink(`space/${space.id}`)} />
    <FlexWidget style={{ width: 'match_parent', flexDirection: 'row', alignItems: 'center' }}>
      <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: appLink(`space/${space.id}`) }}
        style={{ flex: 1, flexDirection: 'column', marginRight: 8 }}>
        {personal || balance === 0
          ? <TextWidget text={message} maxLines={1} truncate="END"
            style={{ fontSize: fit(message, wide ? 15 : 13, room), fontFamily: fontFamily.bold, color: hex(colors.ink) }} />
          : <FlexWidget style={{ flexDirection: 'column' }}>
            <FlexWidget style={{ flexDirection: 'row', alignItems: 'center' }}>
              <SvgWidget svg={line(balance > 0 ? IN : OUT, tone)} style={{ width: 14, height: 14, marginRight: 4 }} />
              <TextWidget text={balance > 0 ? 'You get back' : 'You owe'} maxLines={1} allowFontScaling={false}
                style={{ fontSize: 12, fontFamily: fontFamily.semibold, color: hex(colors.muted) }} />
            </FlexWidget>
            <TextWidget text={amount} maxLines={1} allowFontScaling={false}
              style={{ fontSize: fit(amount, wide && !isShort(size) ? 28 : 22, room), fontFamily: fontFamily.extrabold, color: tone }} />
          </FlexWidget>}
      </FlexWidget>
      <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: appLink(`add-expense?space=${space.id}`) }}
        accessibilityLabel="Add expense" style={{
          width: wide ? 148 : 48, height: buttonHeight, flexDirection: 'row', justifyContent: 'center', alignItems: 'center',
          backgroundColor: hex(colors.primary), borderRadius: 16,
        }}>
        <SvgWidget svg={line(PLUS, colors.onPrimary)} style={{ width: wide ? 18 : 22, height: wide ? 18 : 22 }} />
        {wide && <TextWidget text="Add expense" maxLines={1} allowFontScaling={false}
          style={{ fontSize: 14, fontFamily: fontFamily.bold, color: hex(colors.onPrimary), marginLeft: 6 }} />}
      </FlexWidget>
    </FlexWidget>
  </Frame>;
}
