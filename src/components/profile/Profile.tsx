'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { CircleUserRound } from 'lucide-react';
import { profileAvatars, type AvatarId, type Profile as ProfileData } from '@/lib/profile';
import { Button } from '@/components/ui/button';
import './profile.css';

type ProfileResponse = { profile: ProfileData; email: string | null };

export default function Profile() {
  const router = useRouter();
  const [displayName, setDisplayName] = useState('');
  const [avatarId, setAvatarId] = useState<AvatarId | null>(null);
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [savedProfile, setSavedProfile] = useState<ProfileData | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/profile', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not load your profile. Please try again.');
        return response.json() as Promise<ProfileResponse>;
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        setDisplayName(data.profile.displayName);
        setAvatarId(data.profile.avatarId);
        setEmail(data.email ?? '');
        setSavedProfile(data.profile);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load your profile. Please try again.');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [attempt]);

  const draft = { displayName: displayName.trim(), avatarId };
  const changed = savedProfile !== null && (draft.displayName !== savedProfile.displayName || draft.avatarId !== savedProfile.avatarId);
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!changed || saving) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/profile', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      if (!response.ok) throw new Error('Could not save your profile. Please try again.');
      const data = await response.json() as ProfileResponse;
      setDisplayName(data.profile.displayName); setAvatarId(data.profile.avatarId); setEmail(data.email ?? '');
      setSavedProfile(data.profile);
      setNotice('Profile saved.');
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save your profile. Please try again.');
    } finally { setSaving(false); }
  };

  return <main className="profile-page">
    <header className="profile-header"><h1>Your profile</h1></header>
    <div className="profile-card">
      {loading ? <p className="profile-loading" role="status">Loading profile…</p> : !savedProfile
        ? <div className="profile-load-error"><p role="alert">{error}</p><Button type="button" variant="outline" onClick={() => {
          setError(''); setLoading(true); setAttempt(value => value + 1);
        }}>Retry</Button></div>
        : <form onSubmit={save}>
        <section className="profile-section">
          <label className="profile-label" htmlFor="profile-name">Display name</label>
          <input id="profile-name" className="profile-name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={40} autoComplete="nickname" placeholder="Optional" disabled={saving} />
        </section>
        <fieldset className="profile-section avatar-section" disabled={saving}>
          <legend className="profile-label">Choose an avatar</legend>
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
        <section className="profile-section">
          <label className="profile-label" htmlFor="profile-email">Email</label>
          <input id="profile-email" className="profile-name" value={email} readOnly aria-readonly="true" />
        </section>
        {(changed || error || notice) && <div className="profile-actions">
          <p className="profile-status" role={error ? 'alert' : 'status'}>{error || notice}</p>
          {changed && <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save profile'}</Button>}
        </div>}
      </form>}
      <form className="profile-signout" action="/auth/sign-out" method="post"><Button type="submit" variant="outline">Sign out</Button></form>
    </div>
  </main>;
}
