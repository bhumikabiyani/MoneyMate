import React, { useState } from 'react';
import { Button } from '../Button';
import { Input } from '../Input';
import { Modal } from '../Modal';
import { Text } from '../ui/Text';
import { normalizeInviteCode, type InviteCredential } from '../../services/invitations';

export function InvitationCodeEntry({ onClose, onSubmit, action = 'Preview invitation' }: {
  onClose(): void; onSubmit(credential: InviteCredential): void; action?: string;
}) {
  const [input, setInput] = useState('');
  const [error, setError] = useState('');

  function submit() {
    const code = normalizeInviteCode(input);
    if (code) onSubmit({ code });
    else setError('Enter the eight-character invitation code.');
  }

  return <Modal visible title="Join a space" onClose={onClose} footer={<Button title={action} size="lg" onPress={submit} />}>
    <Text tone="muted" className="mb-4">Ask the person who invited you for their eight-character code.</Text>
    <Input label="Invitation code" placeholder="ABCD-2345" value={input} maxLength={9}
      autoCapitalize="characters" autoCorrect={false} spellCheck={false} autoComplete="off" importantForAutofill="no"
      returnKeyType="go" onSubmitEditing={submit} onChangeText={(value) => { setInput(value); setError(''); }} error={error} />
  </Modal>;
}
