import { notFound, redirect } from 'next/navigation';
import { minimumPasswordLength } from '@/lib/login';
import { profileAvatars } from '@/lib/profile';
import { getHostedOnboarding } from '@/server/hosted/invitations';
import { hostedMode } from '@/server/hosted/config';
import '../sign-in/sign-in.css';

export const metadata = { title: 'Finish setting up | Afterlight', description: 'Create your Afterlight profile.' };

const messages: Record<string, string> = {
  invalid: 'Check the form and try again.',
  username: 'Use 3–30 letters, numbers, or underscores for your username.',
  taken: 'That username is already taken.',
  avatar: 'Choose one of the available avatars.',
  length: `Use at least ${minimumPasswordLength} characters and at most 72 bytes for your password.`,
  same: 'Choose a password different from the temporary one in your email.',
  mismatch: 'The passwords do not match.',
  unavailable: 'Your account could not be created. Try again later.',
};

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (!hostedMode()) notFound();
  const onboarding = await getHostedOnboarding();
  if (!onboarding) redirect('/sign-in?error=invitation');
  const { error } = await searchParams;
  const message = error && Object.hasOwn(messages, error) ? messages[error] : null;
  return <main className="auth-page">
    <section className="auth-card" aria-labelledby="onboarding-title">
      <p className="auth-eyebrow">You’re invited</p><h1 id="onboarding-title">Create your account</h1>
      <p className="auth-copy">Finish setting up your Afterlight profile.</p>
      {message ? <p className="auth-error" role="alert">{message}</p> : null}
      <form className="auth-form" action="/auth/onboarding" method="post">
        <label htmlFor="email">Email address</label><input id="email" type="email" value={onboarding.email} readOnly />
        <label htmlFor="username">Username</label><input id="username" name="username" type="text" autoComplete="username" pattern="[A-Za-z0-9_]{3,30}" minLength={3} maxLength={30} required />
        <label htmlFor="avatarId">Profile avatar</label><select id="avatarId" name="avatarId" defaultValue=""><option value="">Choose an avatar (optional)</option>{profileAvatars.map(avatar => <option key={avatar.id} value={avatar.id}>{avatar.label}</option>)}</select>
        <label htmlFor="password">Password</label><input id="password" name="password" type="password" autoComplete="new-password" minLength={minimumPasswordLength} maxLength={72} required />
        <label htmlFor="confirmPassword">Confirm password</label><input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" minLength={minimumPasswordLength} maxLength={72} required />
        <button type="submit">Create account</button>
      </form>
    </section>
  </main>;
}
