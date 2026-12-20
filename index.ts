import './global.css';
import { Platform } from 'react-native';
import { createElement } from 'react';
import { registerRootComponent } from 'expo';
import { registerWidgetTaskHandler, registerWidgetConfigurationScreen, type WidgetConfigurationScreenProps } from 'react-native-android-widget';
import { INBOX_WIDGET, inboxWidgetTaskHandler } from './src/widgets/ExpenseInboxWidget';
import { widgetTaskHandler } from './src/widgets/GroupBalanceWidget';
import { GroupWidgetConfigScreen } from './src/widgets/GroupWidgetConfigScreen';
import { InboxWidgetConfigScreen } from './src/widgets/InboxWidgetConfigScreen';

import App from './App';

// One handler and one setup screen serve both widgets, told apart by name
if (Platform.OS === 'android') {
  registerWidgetTaskHandler((props) => props.widgetInfo.widgetName === INBOX_WIDGET ? inboxWidgetTaskHandler(props) : widgetTaskHandler(props));
  registerWidgetConfigurationScreen((props: WidgetConfigurationScreenProps) =>
    createElement(props.widgetInfo.widgetName === INBOX_WIDGET ? InboxWidgetConfigScreen : GroupWidgetConfigScreen, props));
}

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
registerRootComponent(App);

