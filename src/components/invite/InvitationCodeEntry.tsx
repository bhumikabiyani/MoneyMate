import React, { useState } from 'react';
import { Button } from '../Button';
import { Input } from '../Input';
import { Modal } from '../Modal';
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

  return <Modal visible title="Enter invitation code" onClose={onClose}>
    <Input label="Invitation code" placeholder="ABCD-2345" value={input} maxLength={9}
      autoCapitalize="characters" autoCorrect={false} spellCheck={false} autoComplete="off" importantForAutofill="no"
      returnKeyType="go" onSubmitEditing={submit} onChangeText={(value) => { setInput(value); setError(''); }} error={error} />
    <Button title={action} onPress={submit} />
  </Modal>;
}
