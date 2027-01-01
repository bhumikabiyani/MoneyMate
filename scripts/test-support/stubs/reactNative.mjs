// Minimal react-native stand-in (tests only): host components are plain element
// type names, enough to import modules that render UI and inspect their output.
export const View = 'View';
export const Text = 'Text';
export const TouchableOpacity = 'TouchableOpacity';
export const Platform = { OS: 'android', select: (o) => o.android ?? o.default };
export const ActivityIndicator = 'ActivityIndicator';
export const ScrollView = 'ScrollView';
/** Tests move the app between states with AppState.to('background' | 'active'). */
const appStateListeners = new Set();
export const AppState = {
  currentState: 'active',
  addEventListener(_type, listener) {
    appStateListeners.add(listener);
    return { remove: () => appStateListeners.delete(listener) };
  },
  to(state) {
    AppState.currentState = state;
    for (const listener of [...appStateListeners]) listener(state);
  },
};
