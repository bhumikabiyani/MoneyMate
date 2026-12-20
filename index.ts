import './global.css';
import { Platform } from 'react-native';
import { registerRootComponent } from 'expo';
import { registerWidgetTaskHandler, registerWidgetConfigurationScreen } from 'react-native-android-widget';
import { widgetTaskHandler } from './src/widgets/GroupBalanceWidget';
import { GroupWidgetConfigScreen } from './src/widgets/GroupWidgetConfigScreen';

import App from './App';

// Register native android widget handlers
if (Platform.OS === 'android') {
  registerWidgetTaskHandler(widgetTaskHandler);
  registerWidgetConfigurationScreen(GroupWidgetConfigScreen);
}

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
registerRootComponent(App);

