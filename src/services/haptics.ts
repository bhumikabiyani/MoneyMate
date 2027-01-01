/**
 * The app's haptic vocabulary: a few short, meaningful taps, never on scroll or
 * on every press. Haptics are decoration: a device without a vibrator, or a
 * failure in the native module, never surfaces to the person.
 *
 * - select:  a chip, segment or choice changed
 * - tap:     the Add button
 * - hold:    a long press opened something extra
 * - success: a save landed (expense, settlement, saving, budget)
 */
type HapticsModule = typeof import('expo-haptics');

// Loaded on first use, not at import: a binary built before expo-haptics was added
// (an older install receiving this code) then simply has no haptics instead of
// failing at startup.
let module: HapticsModule | null | undefined;
function load(): HapticsModule | null {
  if (module === undefined) {
    try {
      module = require('expo-haptics') as HapticsModule;
    } catch {
      module = null;
    }
  }
  return module;
}

const quietly = (run: (haptics: HapticsModule) => Promise<void>) => {
  try {
    const haptics = load();
    if (haptics) void run(haptics).catch(() => undefined);
  } catch {
    // no vibrator, or the native call failed: no haptics
  }
};

export const haptics = {
  select: () => quietly((h) => h.selectionAsync()),
  tap: () => quietly((h) => h.impactAsync(h.ImpactFeedbackStyle.Light)),
  hold: () => quietly((h) => h.impactAsync(h.ImpactFeedbackStyle.Medium)),
  success: () => quietly((h) => h.notificationAsync(h.NotificationFeedbackType.Success)),
};
