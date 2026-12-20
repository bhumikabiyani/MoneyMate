import React from 'react';
import { FlexWidget, SvgWidget, TextWidget } from 'react-native-android-widget';
import { appLink } from '../navigation/deepLinks';
import type { InboxItem } from '../services/inboxParse';
import type { Palette } from '../theme/tokens';
import { fontFamily } from '../theme/tokens';
import { both, hex, inr, line, MARK, PLUS, WIDE, widthOf, type Layout, type Size } from './widgetLayouts';

type Payment = Pick<InboxItem, 'id' | 'payee' | 'source' | 'amount'>;
/** `payments` is empty unless the person chose to show them. */
export type InboxTile = { capture: 'on' | 'off' | 'paused' | 'signedOut'; count: number; payments: Payment[] };

/** Draws both schemes, like the balance widget. */
export const inboxWidget = (tile: InboxTile, size?: Size) =>
  both((colors) => <InboxWidgetLayout tile={tile} colors={colors} size={size} />);

const LINE_HEIGHT = 56;
const ROW = 40;
/** Header and padding around the payment rows. */
const AROUND = 52;
const CHEVRON = 'M9 5L16 12L9 19';

/** Payments that fit: the newest two, or only the header when the widget is narrow or one cell tall. */
function rowsFor({ payments }: InboxTile, size?: Size) {
  if (widthOf(size) < WIDE) return [];
  return payments.slice(0, Math.max(0, Math.min(2, Math.floor(((size?.height || 150) - AROUND) / ROW))));
}

/** Height of the drawn tile in dp; the rest of the widget stays see-through. */
export const inboxTileHeight = (tile: InboxTile, size?: Size) => {
  const rows = rowsFor(tile, size).length;
  return rows ? AROUND + rows * ROW : LINE_HEIGHT;
};

function titleFor({ capture, count }: InboxTile, width: number) {
  const wide = width >= WIDE;
  const openApp = width >= 330 ? 'Open MoneyMate to see your Inbox' : wide ? 'Open MoneyMate' : 'Open app';
  if (capture === 'signedOut') return openApp;
  // Payments already found still need an answer, whatever capture is doing now.
  if (count > 0) return wide ? `${count} ${count === 1 ? 'payment' : 'payments'} to review` : `${count} to review`;
  if (capture === 'off') return wide ? 'Expense Inbox is off' : 'Turn on';
  if (capture === 'paused') return openApp;
  return wide ? 'No payments to review' : 'All done';
}

const open = (uri: string) => ({ clickAction: 'OPEN_URI', clickActionData: { uri } });

export function InboxWidgetLayout({ tile, colors, size }: Layout & { tile: InboxTile }) {
  const wide = widthOf(size) >= WIDE;
  const rows = rowsFor(tile, size);
  const off = tile.capture === 'off' && tile.count === 0;
  const title = titleFor(tile, widthOf(size));
  const click = tile.capture === 'signedOut' ? { clickAction: 'OPEN_APP' } : open(appLink(off ? 'inbox/capture' : 'inbox'));
  return <FlexWidget style={{ width: 'match_parent', height: 'match_parent', justifyContent: 'center' }}>
    <FlexWidget style={{
      width: 'match_parent', height: inboxTileHeight(tile, size), flexDirection: 'column',
      backgroundColor: hex(colors.canvas), borderRadius: rows.length ? 22 : 20, borderWidth: 1, borderColor: hex(colors.line),
    }}>
      <FlexWidget {...click} accessibilityLabel={title} style={{
        width: 'match_parent', height: rows.length ? 44 : 'match_parent', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14,
      }}>
        <SvgWidget svg={MARK} style={{ width: 28, height: 28, marginRight: 10 }} />
        <FlexWidget style={{ flex: 1 }}>
          <TextWidget text={title} maxLines={1} truncate="END" style={{ fontSize: 14, fontFamily: fontFamily.bold, color: hex(colors.ink) }} />
        </FlexWidget>
        {off && wide
          ? <FlexWidget style={{ height: 32, paddingHorizontal: 12, justifyContent: 'center', backgroundColor: hex(colors.primary), borderRadius: 10 }}>
            <TextWidget text="Turn on" maxLines={1} allowFontScaling={false}
              style={{ fontSize: 13, fontFamily: fontFamily.bold, color: hex(colors.onPrimary) }} />
          </FlexWidget>
          : widthOf(size) >= 170 && <SvgWidget svg={line(CHEVRON, colors.muted)} style={{ width: 18, height: 18 }} />}
      </FlexWidget>
      {rows.map((payment) => <PaymentRow key={payment.id} payment={payment} colors={colors} width={widthOf(size)} />)}
    </FlexWidget>
  </FlexWidget>;
}

function PaymentRow({ payment: { id, payee, source, amount }, colors, width }: { payment: Payment; colors: Palette; width: number }) {
  const price = inr(amount);
  // Estimated text widths: the source is left out rather than squeezing the shop's name.
  const room = width - 28 - ROW - price.length * 8.5 - 16;
  const showSource = payee.length * 8 + 8 + source.length * 6.5 <= room;
  return <FlexWidget style={{ width: 'match_parent', height: ROW, flexDirection: 'row', alignItems: 'center', paddingLeft: 14, paddingRight: 10 }}>
    <FlexWidget {...open(appLink('inbox'))} accessibilityLabel={`${payee}, ${price}, ${source}`}
      style={{ flex: 1, height: 'match_parent', flexDirection: 'row', alignItems: 'center' }}>
      <FlexWidget style={{ flex: 1, flexDirection: 'row', alignItems: 'center', marginRight: 8 }}>
        <TextWidget text={payee} maxLines={1} truncate="END" allowFontScaling={false}
          style={{ fontSize: 14, fontFamily: fontFamily.bold, color: hex(colors.ink) }} />
        {showSource && <TextWidget text={source} maxLines={1} allowFontScaling={false}
          style={{ fontSize: 12, fontFamily: fontFamily.medium, color: hex(colors.muted), marginLeft: 8 }} />}
      </FlexWidget>
      <TextWidget text={price} maxLines={1} allowFontScaling={false}
        style={{ fontSize: 14, fontFamily: fontFamily.extrabold, color: hex(colors.ink), marginRight: 8 }} />
    </FlexWidget>
    <FlexWidget {...open(appLink(`inbox?item=${encodeURIComponent(id)}`))} accessibilityLabel={`Add ${payee}, ${price}`}
      style={{ width: ROW, height: ROW, justifyContent: 'center', alignItems: 'center' }}>
      <FlexWidget style={{ width: 32, height: 32, justifyContent: 'center', alignItems: 'center', backgroundColor: hex(colors.primary), borderRadius: 10 }}>
        <SvgWidget svg={line(PLUS, colors.onPrimary)} style={{ width: 18, height: 18 }} />
      </FlexWidget>
    </FlexWidget>
  </FlexWidget>;
}
