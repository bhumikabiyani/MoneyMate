import React, { useState } from 'react';
import { View } from 'react-native';
import { Plus, X } from 'lucide-react-native';
import { Button } from './Button';
import { Input } from './Input';
import { Icon } from './ui/Icon';
import { PressableScale } from './ui/PressableScale';
import { Text } from './ui/Text';
import { financialText } from '../services/financialInputs';
import { categoryIcons, customCategoryIcon, suggestCategoryIcon } from '../utils/categoryIcons';

/** Creates a category where it is needed: a name, a suggested icon (or any emoji), done. */
export function NewCategory({ spaceName, action, disabled, onCreate, onCancel }: {
  spaceName: string; action: string; disabled: boolean;
  onCreate(name: string, icon: string): Promise<void>; onCancel?: () => void;
}) {
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [typingEmoji, setTypingEmoji] = useState(false);
  const [emojiText, setEmojiText] = useState('');
  const icon = picked ?? suggestCategoryIcon(name);
  const ownEmoji = picked !== null && !categoryIcons.includes(picked) ? picked : null;
  const emojiInvalid = emojiText.trim() !== '' && customCategoryIcon(emojiText) === null;

  function typeEmoji(text: string) {
    setEmojiText(text);
    const emoji = customCategoryIcon(text);
    if (emoji) {
      setPicked(emoji);
      setTypingEmoji(false);
      setEmojiText('');
    }
  }

  async function create() {
    if (saving) return;
    setError('');
    setSaving(true);
    try {
      await onCreate(financialText(name, 30, 'Name'), icon);
      setName('');
      setPicked(null);
      setTypingEmoji(false);
      setEmojiText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the category.');
    } finally { setSaving(false); }
  }

  return <View className="rounded-[18px] border border-primary bg-surface p-3.5 mb-4">
    <View className="flex-row items-center justify-between mb-2.5 min-h-[32px]">
      <Text variant="bodyStrong" weight="extrabold" numberOfLines={1} className="flex-1 mr-2">New category in {spaceName}</Text>
      {onCancel && <PressableScale accessibilityRole="button" accessibilityLabel="Cancel new category" onPress={onCancel} disabled={saving} hitSlop={8}
        className="w-8 h-8 rounded-full bg-raised items-center justify-center"><Icon icon={X} size={16} strokeWidth={2} /></PressableScale>}
    </View>
    <View className="flex-row items-center">
      <View className="w-12 h-12 rounded-control bg-raised items-center justify-center mr-2">
        <Text style={{ fontSize: 22, lineHeight: 30 }}>{icon}</Text>
      </View>
      <Input accessibilityLabel="Category name" placeholder="e.g. Office Food" value={name} maxLength={30} autoFocus={!!onCancel}
        editable={!saving} returnKeyType="done" onSubmitEditing={() => { if (!disabled && name.trim()) void create(); }}
        onChangeText={(value) => { setName(value); setError(''); }} containerClassName="mb-0 flex-1" />
    </View>
    <View className="flex-row flex-wrap gap-1.5 mt-2.5">
      {categoryIcons.map((option) => <PressableScale key={option} accessibilityRole="button" accessibilityLabel={`Icon ${option}`}
        accessibilityState={{ selected: option === icon }} disabled={saving} onPress={() => setPicked(option)} hitSlop={2}
        className={`w-10 h-10 rounded-[11px] items-center justify-center border-2 ${option === icon ? 'bg-primary-soft border-primary' : 'bg-raised border-raised'}`}>
        <Text style={{ fontSize: 19, lineHeight: 26 }}>{option}</Text>
      </PressableScale>)}
      <PressableScale accessibilityRole="button" accessibilityLabel={ownEmoji ? `Your emoji ${ownEmoji}. Change it` : 'Use any emoji'}
        accessibilityState={{ selected: ownEmoji !== null, expanded: typingEmoji }} disabled={saving} hitSlop={2}
        onPress={() => { setTypingEmoji((open) => !open); setEmojiText(''); }}
        className={`w-10 h-10 rounded-[11px] items-center justify-center border-2 ${ownEmoji ? 'bg-primary-soft border-primary' : 'bg-raised border-dashed border-primary'}`}>
        {ownEmoji ? <Text style={{ fontSize: 19, lineHeight: 26 }}>{ownEmoji}</Text> : <Icon icon={Plus} size={18} strokeWidth={2.2} color="primary" />}
      </PressableScale>
    </View>
    {typingEmoji && <View className="mt-2.5">
      <Input accessibilityLabel="Your emoji" placeholder="Type or paste one emoji" value={emojiText} maxLength={32} autoFocus
        editable={!saving} autoCorrect={false} autoCapitalize="none" onChangeText={typeEmoji} containerClassName="mb-0" />
      <Text variant="caption" tone={emojiInvalid ? 'owe' : 'muted'} className="mt-1.5">
        {emojiInvalid ? 'Use a single emoji.' : 'Open the emoji panel on your keyboard and pick one.'}
      </Text>
    </View>}
    {error !== '' && <Text variant="caption" tone="owe" accessibilityRole="alert" className="mt-2">{error}</Text>}
    <View className="flex-row items-center mt-3">
      <Text variant="caption" tone="muted" className="flex-1 mr-3">Only people in this space see it. Remove it later under Categories.</Text>
      <Button title={action} size="sm" loading={saving} disabled={disabled || !name.trim()} onPress={() => void create()} />
    </View>
  </View>;
}
