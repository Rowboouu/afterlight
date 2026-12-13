import { notFound, redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { minimumPasswordLength, newPasswordMessages } from '@/lib/login';
import AvatarPicker from '@/components/profile/AvatarPicker';
import { getHostedOnboarding } from '@/server/hosted/invitations';
import { hostedMode } from '@/server/hosted/config';
import { localRead } from '@/server/local-request';
import OnboardingWizard from './OnboardingWizard';
import '../sign-in/sign-in.css';
import './onboarding.css';

export const metadata = { title: 'Finish setting up | Afterlight', description: 'Create your Afterlight profile.' };

const messages: Record<string, string> = {
  invalid: 'Check the form and try again.',
  username: 'Use 3–30 letters, numbers, or underscores for your username.',
  taken: 'That username is already taken.',
  avatar: 'Choose one of the available avatars.',
  length: newPasswordMessages.length,
  requirements: newPasswordMessages.requirements,
  weak: 'Supabase rejected this password. Try a stronger one.',
  same: 'Choose a password different from the temporary one in your email.',
  mismatch: 'The passwords do not match.',
  unavailable: 'Your account could not be created. Try again later.',
};

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ error?: string; preview?: string }> }) {
  const { error, preview: requestedPreview } = await searchParams;
  const preview = requestedPreview === '1';
  if (preview && (process.env.NODE_ENV !== 'development' || process.env.VERCEL === '1' || !localRead({ headers: await headers() }))) {
    notFound();
  }
  if (!preview && !hostedMode()) notFound();
  const onboarding = preview ? { email: 'invitee@example.test' } : await getHostedOnboarding();
  if (!onboarding) redirect('/sign-in?error=invitation');
  const message = !preview && error && Object.hasOwn(messages, error) ? messages[error] : null;
  return <main className="auth-page onboarding-page">
    <section className="auth-card onboarding-card">
      {message ? <p className="auth-error" role="alert">{message}</p> : null}
      <OnboardingWizard
        preview={preview}
        account={
          <>
            <div className="onboarding-field">
              <label htmlFor="email">Email address</label>
              <input id="email" type="email" value={onboarding.email} readOnly />
            </div>
            <div className="onboarding-field">
              <label htmlFor="username">Username</label>
              <input id="username" name="username" type="text" autoComplete="username" pattern="[A-Za-z0-9_]{3,30}" minLength={3} maxLength={30} required />
            </div>
          </>
        }
        avatar={
          <fieldset className="onboarding-avatar">
            <legend className="sr-only">Profile avatar</legend>
            <AvatarPicker name="avatarId" />
          </fieldset>
        }
        password={
          <>
            <div className="onboarding-field">
              <label htmlFor="password">Password</label>
              <input id="password" name="password" type="password" autoComplete="new-password" minLength={minimumPasswordLength} aria-describedby="onboarding-password-checklist" required />
            </div>
            <div className="onboarding-field">
              <label htmlFor="confirmPassword">Confirm password</label>
              <input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" aria-describedby="onboarding-password-checklist" required />
            </div>
          </>
        }
      />
    </section>
  </main>;
}
