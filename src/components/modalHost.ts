import { AppState } from 'react-native';

/**
 * Widget setup runs in its own Android activity, in the same process as the app. When it
 * closes, React Native drops the native dialog of every open Modal, also the app's, while
 * the Modal still believes it is visible: the sheet is gone and opening it again does
 * nothing. Sheets use this number as a key, so one that should be open is drawn again when
 * the app is back in front (a dialog can't attach before that).
 */
let shown = 0;
let dropped = false;
const listeners = new Set<() => void>();

function redraw() {
  if (!dropped || AppState.currentState !== 'active') return;
  dropped = false;
  shown++;
  for (const listener of listeners) listener();
}
AppState.addEventListener('change', redraw);

export const modalHost = {
  snapshot: () => shown,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  /** Widget setup has closed and took the app's open dialogs with it. */
  setupClosed() {
    dropped = true;
    redraw();
  },
};
