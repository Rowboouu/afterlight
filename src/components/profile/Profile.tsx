'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import AvatarPicker from '@/components/profile/AvatarPicker';
import { type AvatarId, type Profile as ProfileData } from '@/lib/profile';
import './profile.css';

export default function Profile({ profile }: { profile: ProfileData }) {
  const router = useRouter();
  const [avatarId, setAvatarId] = useState<AvatarId | null>(profile.avatarId);
  const [savedAvatarId, setSavedAvatarId] = useState<AvatarId | null>(profile.avatarId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const changed = avatarId !== savedAvatarId;
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!changed || saving) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/profile', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ avatarId }),
      });
      if (!response.ok) throw new Error('Could not save your avatar. Please try again.');
      setSavedAvatarId(avatarId);
      setNotice('Avatar saved.');
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save your avatar. Please try again.');
    } finally { setSaving(false); }
  };

  return <div className="profile-editor">
    <form onSubmit={save}>
      <fieldset className="profile-avatar-section" disabled={saving}>
        <legend>Choose an avatar</legend>
        <AvatarPicker name="avatar" value={avatarId} emptyValue="default" onChange={setAvatarId} />
      </fieldset>
      {(changed || error || notice) && <div className="form-actions profile-actions">
        {error || notice ? <p className="profile-status" role={error ? 'alert' : 'status'}>{error || notice}</p> : null}
        {changed && <button type="submit" className="button-primary" disabled={saving}>{saving ? 'Saving…' : 'Save avatar'}</button>}
      </div>}
    </form>
  </div>;
}
