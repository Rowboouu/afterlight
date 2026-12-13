import InvitationsSection from '@/components/settings/InvitationsSection';
import SettingsPanel from '@/components/settings/SettingsPanel';
import { hostedMode } from '@/server/hosted/config';
import { invitationMailConfigured } from '@/server/hosted/invitation-mail';
import { getHostedInvitationAdmin } from '@/server/hosted/invitations';

export const metadata = { title: 'Settings | Afterlight', description: 'Playback, library and local media settings.' };

export default async function SettingsPage({ searchParams }: {
  searchParams: Promise<{ invitationStatus?: string }>;
}) {
  const hosted = hostedMode();
  const admin = await getHostedInvitationAdmin();
  if (!admin) return <SettingsPanel hosted={hosted} />;

  const { invitationStatus } = await searchParams;
  return <SettingsPanel hosted={hosted} invitationSection={
    <InvitationsSection status={invitationStatus} configured={invitationMailConfigured()} />
  } />;
}
