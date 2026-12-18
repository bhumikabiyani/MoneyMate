import React from 'react';
import { KeyboardAvoidingView, Modal as RNModal, Platform, Pressable, ScrollView, View } from 'react-native';
import Animated, { FadeIn, SlideInDown, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X } from 'lucide-react-native';
import { PressableScale } from './ui/PressableScale';
import { Text } from './ui/Text';
import { ThemeScope, useTheme } from '../theme/ThemeProvider';
import { motion } from '../theme/tokens';

interface ModalProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

/**
 * The bottom sheet used for every form. It springs up over a dimmed backdrop
 * (a fade with Reduce Motion), closes from the backdrop, the close button or
 * Android back, and keeps its footer above the keyboard and the home indicator.
 */
export const Modal: React.FC<ModalProps> = ({ visible, onClose, title, children, footer }) => {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const insets = useSafeAreaInsets();
  const enter = reduced ? FadeIn.duration(motion.fade) : SlideInDown.springify().damping(motion.sheet.damping).stiffness(motion.sheet.stiffness).mass(motion.sheet.mass);

  return (
    <RNModal visible={visible} transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <ThemeScope style={{ flex: 1 }}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, justifyContent: 'flex-end' }}>
          <Animated.View entering={FadeIn.duration(motion.fade)} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.scrim }}>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={{ flex: 1 }} />
          </Animated.View>
          <Animated.View entering={enter} accessibilityViewIsModal
            style={{ maxHeight: '92%', backgroundColor: colors.canvas, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingBottom: Math.max(insets.bottom, 16) }}>
            <View className="w-10 h-[5px] rounded-full bg-line self-center mt-2.5 mb-2" />
            {title && <View className="flex-row justify-between items-center px-5 pb-3">
              <Text variant="heading" accessibilityRole="header" className="flex-1 mr-3">{title}</Text>
              <PressableScale accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={6}
                className="w-9 h-9 rounded-full bg-raised items-center justify-center">
                <X size={18} color={colors.ink} strokeWidth={2} />
              </PressableScale>
            </View>}
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={{ flexShrink: 1 }}
              contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 12 }}>
              {children}
            </ScrollView>
            {footer && <View className="px-5 pt-3 border-t border-line">{footer}</View>}
          </Animated.View>
        </KeyboardAvoidingView>
      </ThemeScope>
    </RNModal>
  );
};
