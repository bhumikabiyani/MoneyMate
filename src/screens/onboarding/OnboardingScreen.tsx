import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  OnboardingAction, OnboardingChoice, OnboardingField, OnboardingLayout, OnboardingPanel, onboardingStyles as styles,
} from '../../components/onboarding/OnboardingControls';
import { useAuth } from '../../hooks/useAuth';
import { useOnboarding } from '../../hooks/useOnboarding';
import { useInviteIntent } from '../../navigation/InviteIntentProvider';
import { presetAvatars, usageChoices, type PresetAvatar } from '../../services/onboarding';
import type { OnboardingState, createOnboardingFlow } from '../../services/onboardingFlow';
import { onboardingTheme } from '../../theme/onboardingTheme';
import { AccountScreen } from '../AccountScreen';

const avatarLabels: Record<PresetAvatar, string> = {
  '🙂': 'Smile', '🌿': 'Leaf', '🌙': 'Moon', '🌻': 'Sunflower', '🪴': 'Plant', '✨': 'Sparkles',
};

type SetupState = Extract<OnboardingState, { status: 'setup' }>;
type Flow = ReturnType<typeof createOnboardingFlow>;

function SetupStep({ state, flow, notificationAccessAvailable }: {
  state: SetupState; flow: Flow; notificationAccessAvailable: boolean;
}) {
  const { draft, busy, error } = state;
  const { displayName, avatar, usage, sharedName } = draft;
  const back = <OnboardingAction label="Back" secondary disabled={busy} onPress={() => void flow.back()} />;

  switch (draft.step) {
    case 'profile':
      return (
        <OnboardingLayout title="Set up your profile" description="Choose the name people will see in shared spaces." error={error}>
          <OnboardingField label="Display name" value={displayName} maxLength={80} onChangeText={(value) => flow.edit({ displayName: value })} disabled={busy} />
          <View style={styles.group}>
            <Text style={styles.label}>Avatar · Optional</Text>
            <View style={styles.avatarRow} accessibilityRole="radiogroup">
              {presetAvatars.map((preset) => (
                <Pressable
                  key={preset} accessibilityRole="radio" accessibilityLabel={avatarLabels[preset]}
                  accessibilityState={{ checked: avatar === preset, disabled: busy }} disabled={busy}
                  onPress={() => flow.edit({ avatar: avatar === preset ? null : preset })}
                  style={[styles.avatar, avatar === preset && styles.avatarSelected]}
                >
                  <Text style={styles.avatarText}>{preset}</Text>
                </Pressable>
              ))}
            </View>
            {avatar && <OnboardingAction label="Use default avatar" secondary disabled={busy} onPress={() => flow.edit({ avatar: null })} />}
          </View>
          <OnboardingAction label="Continue" disabled={busy} onPress={() => void flow.profile(displayName, avatar)} />
        </OnboardingLayout>
      );
    case 'usage':
      return (
        <OnboardingLayout title="How will you use MoneyMate?" description="Your personal space is already set up." error={error}>
          <View accessibilityRole="radiogroup" style={styles.group}>
            {usageChoices.map(({ value, label, description }) => (
              <OnboardingChoice key={value} label={label} description={description}
                selected={usage === value} disabled={busy} onPress={() => flow.edit({ usage: value })} />
            ))}
          </View>
          <View style={styles.actions}>
            <OnboardingAction label="Continue" disabled={busy || !usage} onPress={() => { if (usage) void flow.usage(usage); }} />
            {back}
          </View>
        </OnboardingLayout>
      );
    case 'shared':
      return (
        <OnboardingLayout title="Name your shared space" description="You'll own this space. Your personal finances have their own space." error={error}>
          <OnboardingField label="Shared space name" value={sharedName} maxLength={120} onChangeText={(value) => flow.edit({ sharedName: value })} disabled={busy} />
          <View style={styles.actions}>
            <OnboardingAction label="Continue" disabled={busy} onPress={() => void flow.shared(sharedName)} />
            {back}
          </View>
        </OnboardingLayout>
      );
    case 'disclosure':
      return (
        <OnboardingLayout title="Smart expense tracking" description="Optional Android notification access" error={error}>
          <OnboardingPanel>
            <Text style={styles.label}>What MoneyMate reads</Text>
            <Text style={styles.description}>MoneyMate reads payment alert previews from supported wallet, bank, SMS and Gmail apps, even when MoneyMate is closed. It uses the app, title and preview text to suggest expenses.</Text>
            <Text style={styles.label}>What stays private</Text>
            <Text style={styles.description}>Previews and suggestions stay in private storage on this device. Only expense details you choose to save will sync. Members of a shared space can see expenses you save there.</Text>
            <Text style={styles.label}>How to turn it off</Text>
            <Text style={styles.description}>Open Notification access in Android settings and turn off MoneyMate.</Text>
          </OnboardingPanel>
          <View style={styles.actions}>
            {notificationAccessAvailable ? (
              <OnboardingAction label="Allow notification access" disabled={busy} onPress={() => void flow.allowNotifications()} />
            ) : <Text style={styles.description}>Notification access is unavailable on this device.</Text>}
            <OnboardingAction label="Not now" secondary={notificationAccessAvailable} disabled={busy} onPress={() => void flow.skipNotifications()} />
            {back}
          </View>
        </OnboardingLayout>
      );
    case 'finish':
      return (
        <OnboardingLayout title="Finish setup" description={draft.sharedName
          ? `Your personal space is ready. We'll set up ${draft.sharedName} when you finish.`
          : 'Your personal space is ready.'} error={error}>
          <View style={styles.actions}>
            <OnboardingAction label={busy ? 'Finishing…' : 'Finish setup'} disabled={busy} onPress={() => void flow.finish()} />
            {!draft.completionPending && back}
          </View>
        </OnboardingLayout>
      );
  }
}

export function OnboardingScreen() {
  const { state: auth, signOut } = useAuth();
  if (auth.status !== 'signedIn') return null;
  return <AccountOnboarding key={auth.userId} accountId={auth.userId} signOut={() => void signOut()} />;
}

function AccountOnboarding({ accountId, signOut }: { accountId: string; signOut(): void }) {
  const { state, flow, notificationAccessAvailable } = useOnboarding(accountId);
  const { pending, queue } = useInviteIntent(accountId);
  const [enterCode, setEnterCode] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const openPreview = useCallback(() => setShowPreview(true), []);
  const closePreview = useCallback(() => setShowPreview(false), []);
  useEffect(() => {
    if (__DEV__ && state.status === 'ready' && pending) setShowPreview(true);
  }, [state.status, pending]);
  switch (state.status) {
    case 'ready':
      if (__DEV__ && showPreview) {
        const { SpacesPreview } = require('../spaces/SpacesPreview') as typeof import('../spaces/SpacesPreview');
        return <SpacesPreview accountId={accountId} onExit={closePreview} />;
      }
      return <AccountScreen onOpenSpaces={__DEV__ ? openPreview : undefined} />;
    case 'loading':
      return (
        <OnboardingLayout title="Loading your profile">
          <ActivityIndicator color={onboardingTheme.colors.accent} />
        </OnboardingLayout>
      );
    case 'profileError':
      return (
        <OnboardingLayout title="Your profile couldn’t be loaded" description="Check your connection and try again.">
          <OnboardingAction label="Retry" onPress={() => void flow.load()} />
          <OnboardingAction label="Sign out" secondary onPress={signOut} />
        </OnboardingLayout>
      );
    case 'setup': {
      const CodeEntry = __DEV__ && enterCode
        ? (require('../../components/invite/InvitationCodeEntry') as typeof import('../../components/invite/InvitationCodeEntry')).InvitationCodeEntry
        : null;
      return (
        <View style={{ flex: 1, backgroundColor: onboardingTheme.colors.background }}>
          <SetupStep key={state.draft.step} state={state} flow={flow} notificationAccessAvailable={notificationAccessAvailable} />
          <SafeAreaView edges={['bottom']} style={{ paddingHorizontal: onboardingTheme.spacing.screen, paddingBottom: onboardingTheme.spacing.compact }}>
            {__DEV__ && pending && <Text style={styles.description}>You can review your invitation after setup.</Text>}
            {__DEV__ && !pending && state.draft.step === 'finish' && <OnboardingAction label="Enter invitation code" secondary
              disabled={state.busy} onPress={() => setEnterCode(true)} />}
            <OnboardingAction label="Sign out" secondary onPress={signOut} />
          </SafeAreaView>
          {CodeEntry && <CodeEntry action="Review after setup" onClose={() => setEnterCode(false)} onSubmit={(credential) => {
            queue(credential);
            setEnterCode(false);
          }} />}
        </View>
      );
    }
  }
}
