// react-native-android-widget stand-in (tests only). `widgetUpdates` records
// requestWidgetUpdate calls so tests can render what each placed widget would show.
export const FlexWidget = 'FlexWidget';
export const TextWidget = 'TextWidget';
export const SvgWidget = 'SvgWidget';
export const widgetUpdates = [];
export async function requestWidgetUpdate(options) { widgetUpdates.push(options); }
