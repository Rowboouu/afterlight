'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { CircleUserRound } from 'lucide-react';
import { profileAvatars, type AvatarId, type Profile as ProfileData } from '@/lib/profile';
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
        <div className="avatar-grid" role="radiogroup" aria-label="Profile avatar">
          <label className="avatar-choice">
            <input type="radio" name="avatar" value="default" checked={avatarId === null} onChange={() => setAvatarId(null)} />
            <span className="avatar-art avatar-placeholder" aria-hidden="true"><CircleUserRound size={36} /></span>
            <span className="avatar-label">Default</span>
          </label>
          {profileAvatars.map((avatar) => <label className="avatar-choice" key={avatar.id}>
            <input type="radio" name="avatar" value={avatar.id} checked={avatarId === avatar.id} onChange={() => setAvatarId(avatar.id)} />
            <span className="avatar-art"><Image src={avatar.src} alt="" width={74} height={74} unoptimized /></span>
            <span className="avatar-label">{avatar.label}</span>
          </label>)}
        </div>
      </fieldset>
      {(changed || error || notice) && <div className="form-actions profile-actions">
        {error || notice ? <p className="profile-status" role={error ? 'alert' : 'status'}>{error || notice}</p> : null}
        {changed && <button type="submit" className="button-primary" disabled={saving}>{saving ? 'Saving…' : 'Save avatar'}</button>}
      </div>}
    </form>
  </div>;
}
