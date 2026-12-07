import { useState } from 'react';
import { account } from '../lib/supabase';
import { useToast } from '../context';
import { Modal, Field } from './ui';

/** Changes the password of whoever is signed in with email (owner or platform admin). */
export default function PasswordDialog({ onClose }) {
  const toast = useToast();
  const [f, setF] = useState({ password: '', password2: '' });
  async function save() {
    if (f.password.length < 8) return toast('Use at least 8 characters', 'error');
    if (f.password !== f.password2) return toast('The new passwords do not match', 'error');
    const { error } = await account.auth.updateUser({ password: f.password });
    if (error) return toast(error.message, 'error');
    toast('Password changed');
    onClose();
  }
  return (
    <Modal title="Change password" size="sm" onClose={onClose} footer={<button className="btn-primary" onClick={save}>Save</button>}>
      <div className="space-y-4">
        <Field label="New password" hint="At least 8 characters."><input className="input" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
        <Field label="Repeat new password"><input className="input" type="password" autoComplete="new-password" value={f.password2} onChange={(e) => setF({ ...f, password2: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}
