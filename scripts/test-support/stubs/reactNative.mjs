// Minimal react-native stand-in (tests only): host components are plain element
// type names, enough to import modules that render UI and inspect their output.
export const View = 'View';
export const Text = 'Text';
export const TouchableOpacity = 'TouchableOpacity';
export const Platform = { OS: 'android', select: (o) => o.android ?? o.default };
export const ActivityIndicator = 'ActivityIndicator';
export const ScrollView = 'ScrollView';
