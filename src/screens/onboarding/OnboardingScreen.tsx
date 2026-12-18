import React, { useCallback, useState } from 'react';
import type { PushTarget } from '../../navigation/pushIntent';
import { ReadyNavigation } from '../../navigation/AppLinks';
import { SpacesApp } from '../spaces/SpacesApp';
import { InvitationCodeEntry } from '../../components/invite/InvitationCodeEntry';
import { ActivityIndicator, View } from 'react-native';
import { PressableScale } from '../../components/ui/PressableScale';
import { Text } from '../../components/ui/Text';
import { useTheme } from '../../theme/ThemeProvider';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  OnboardingAction, OnboardingChoice, OnboardingField, OnboardingLayout, OnboardingPanel,
} from '../../components/onboarding/OnboardingControls';
import { useAuth } from '../../hooks/useAuth';
import { useOnboarding } from '../../hooks/useOnboarding';
import { useLaunchReady } from '../../navigation/LaunchScreen';
import { useInviteIntent } from '../../navigation/InviteIntentProvider';
import { presetAvatars, usageChoices, type PresetAvatar } from '../../services/onboarding';
import type { OnboardingState, createOnboardingFlow } from '../../services/onboardingFlow';
import { PendingDeletionPanel, usePendingDeletion } from '../PendingDeletionPanel';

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
          <View className="mb-6">
            <Text variant="overline" tone="muted" className="mb-2">Avatar · Optional</Text>
            <View className="flex-row flex-wrap gap-2.5" accessibilityRole="radiogroup">
              {presetAvatars.map((preset) => (
                <PressableScale
                  key={preset} accessibilityRole="radio" accessibilityLabel={avatarLabels[preset]}
                  accessibilityState={{ checked: avatar === preset, disabled: busy }} disabled={busy}
                  onPress={() => flow.edit({ avatar: avatar === preset ? null : preset })}
                  className={`w-[52px] h-[52px] rounded-full items-center justify-center border-2 ${avatar === preset ? 'bg-primary-soft border-primary' : 'bg-surface border-line'}`}
                >
                  <Text style={{ fontSize: 24, lineHeight: 32 }}>{preset}</Text>
                </PressableScale>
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
          <View accessibilityRole="radiogroup" className="gap-3">
            {usageChoices.map(({ value, label, description }) => (
              <OnboardingChoice key={value} label={label} description={description}
                selected={usage === value} disabled={busy} onPress={() => flow.edit({ usage: value })} />
            ))}
          </View>
          <View className="gap-2 mt-6">
            <OnboardingAction label="Continue" disabled={busy || !usage} onPress={() => { if (usage) void flow.usage(usage); }} />
            {back}
          </View>
        </OnboardingLayout>
      );
    case 'shared':
      return (
        <OnboardingLayout title="Name your shared space" description="You'll own this space. Your personal finances have their own space." error={error}>
          <OnboardingField label="Shared space name" value={sharedName} maxLength={120} onChangeText={(value) => flow.edit({ sharedName: value })} disabled={busy} />
          <View className="gap-2 mt-6">
            <OnboardingAction label="Continue" disabled={busy} onPress={() => void flow.shared(sharedName)} />
            {back}
          </View>
        </OnboardingLayout>
      );
    case 'disclosure':
      return (
        <OnboardingLayout title="Smart expense tracking" description="Optional Android notification access" error={error}>
          <OnboardingPanel>
            <Text variant="bodyStrong" className="mb-1">What MoneyMate reads</Text>
            <Text tone="muted" className="mb-4">MoneyMate reads payment alert previews from supported wallet, bank, SMS and Gmail apps, even when MoneyMate is closed. It uses the app, title and preview text to suggest expenses.</Text>
            <Text variant="bodyStrong" className="mb-1">What stays private</Text>
            <Text tone="muted" className="mb-4">Previews and suggestions stay in private storage on this device. Only expense details you choose to save will sync. Members of a shared space can see expenses you save there.</Text>
            <Text variant="bodyStrong" className="mb-1">How to turn it off</Text>
            <Text tone="muted" className="mb-4">Open Notification access in Android settings and turn off MoneyMate.</Text>
          </OnboardingPanel>
          <View className="gap-2 mt-6">
            {notificationAccessAvailable ? (
              <OnboardingAction label="Allow notification access" disabled={busy} onPress={() => void flow.allowNotifications()} />
            ) : <Text tone="muted" className="mb-4">Notification access is unavailable on this device.</Text>}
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
          <View className="gap-2 mt-6">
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
  const { colors } = useTheme();
  const { state, flow, notificationAccessAvailable } = useOnboarding(accountId);
  // When setup is done, Home decides when the launch screen lifts.
  useLaunchReady(state.status === 'setup' || state.status === 'profileError');
  const { pending, queue } = useInviteIntent(accountId);
  const [enterCode, setEnterCode] = useState(false);
  const [pushTarget, setPushTarget] = useState<PushTarget | null>(null);
  const open = useCallback((target: PushTarget) => setPushTarget(target), []);
  const deletionPending = usePendingDeletion(accountId);
  switch (state.status) {
    case 'ready':
      return <>
        <ReadyNavigation accountId={accountId} open={open} />
        <SpacesApp accountId={accountId} target={pushTarget} />
      </>;
    case 'loading':
      return (
        <OnboardingLayout title="Loading your profile">
          <ActivityIndicator color={colors.primary} />
        </OnboardingLayout>
      );
    case 'profileError':
      // A partially deleted account can no longer load its profile: let it finish deleting.
      if (deletionPending.pending) return <PendingDeletionPanel signOut={signOut} />;
      return (
        <OnboardingLayout title="Your profile couldn’t be loaded" description="Check your connection and try again.">
          <OnboardingAction label="Retry" onPress={() => { deletionPending.recheck(); void flow.load(); }} />
          <OnboardingAction label="Sign out" secondary onPress={signOut} />
        </OnboardingLayout>
      );
    case 'setup': {
      return (
        <View className="flex-1 bg-canvas">
          <SetupStep key={state.draft.step} state={state} flow={flow} notificationAccessAvailable={notificationAccessAvailable} />
          <SafeAreaView edges={['bottom']} style={{ paddingHorizontal: 24, paddingBottom: 10 }}>
            {pending && <Text tone="muted" className="mb-4">You can review your invitation after setup.</Text>}
            {!pending && state.draft.step === 'finish' && <OnboardingAction label="Enter invitation code" secondary
              disabled={state.busy} onPress={() => setEnterCode(true)} />}
            <OnboardingAction label="Sign out" secondary onPress={signOut} />
          </SafeAreaView>
          {enterCode && <InvitationCodeEntry action="Review after setup" onClose={() => setEnterCode(false)} onSubmit={(credential) => {
            queue(credential);
            setEnterCode(false);
          }} />}
        </View>
      );
    }
  }
}
