import { notFound } from 'next/navigation';
import Profile from '@/components/profile/Profile';
import { hostedMode } from '@/server/hosted/config';

export const metadata = { title: 'Your profile | Afterlight', description: 'Manage your Afterlight profile.' };

export default function ProfilePage() {
  if (!hostedMode()) notFound();
  return <Profile />;
}
