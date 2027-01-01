import React from 'react';
import { Pressable, Text, View, StyleSheet, Platform } from 'react-native';
import Svg, { Path } from 'react-native-svg';

/**
 * "Continue with Google" button following Google's Sign in with Google branding
 * guidelines (https://developers.google.com/identity/branding-guidelines), dark
 * theme, pill shape. The colours, font, sizes and the standard four-colour "G"
 * mark below are Google's required values: they intentionally do NOT come from
 * the app theme and must not be restyled during the app redesign.
 */
const GOOGLE_DARK = {
  fill: '#131314',
  stroke: '#8E918F',
  text: '#E3E3E3',
};

const GoogleG: React.FC<{ size: number }> = ({ size }) => (
  <Svg width={size} height={size} viewBox="0 0 48 48" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <Path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <Path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <Path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <Path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </Svg>
);

export const GoogleSignInButton: React.FC<{ onPress: () => void; disabled?: boolean }> = ({ onPress, disabled = false }) => {
  // Pressed state is tracked here because function styles on Pressable are
  // dropped on device (M31-D2); a static style array renders reliably.
  const [pressed, setPressed] = React.useState(false);
  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel="Continue with Google"
      accessibilityState={{ disabled }}
      style={[styles.button, pressed && !disabled && styles.pressed, disabled && styles.disabled]}
    >
      <View style={styles.content}>
        <GoogleG size={20} />
        <Text style={styles.label}>Continue with Google</Text>
      </View>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  button: {
    height: 40,
    minWidth: 220,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: GOOGLE_DARK.stroke,
    backgroundColor: GOOGLE_DARK.fill,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  pressed: { opacity: 0.88 },
  disabled: { opacity: 0.38 },
  content: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  label: {
    marginLeft: 10,
    color: GOOGLE_DARK.text,
    fontSize: 14,
    lineHeight: 20,
    // Roboto Medium (the Android system font)
    fontFamily: Platform.OS === 'android' ? 'sans-serif-medium' : undefined,
    fontWeight: '500',
  },
});
