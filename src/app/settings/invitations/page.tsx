import { notFound, redirect } from 'next/navigation';
import { hostedMode } from '@/server/hosted/config';
import { getHostedInvitationAdmin } from '@/server/hosted/invitations';

export const metadata = { title: 'Invitations | Afterlight', description: 'Invite people to Afterlight.' };

export default async function InvitationsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  if (!hostedMode()) notFound();
  if (!(await getHostedInvitationAdmin())) notFound();
  const { status } = await searchParams;
  const target = typeof status === 'string' && status
    ? `/settings?invitationStatus=${encodeURIComponent(status)}#invitations`
    : '/settings#invitations';
  redirect(target);
}
