import { headers } from 'next/headers';
import InvitationsSection from '@/components/settings/InvitationsSection';
import SettingsPanel from '@/components/settings/SettingsPanel';
import { hostedMode } from '@/server/hosted/config';
import { invitationMailConfigured } from '@/server/hosted/invitation-mail';
import { getHostedInvitationAdmin } from '@/server/hosted/invitations';
import { localRead } from '@/server/local-request';
import { readProviderControls } from '@/server/providers';

export const metadata = { title: 'Settings | Afterlight', description: 'Playback, library and local media settings.' };

export default async function SettingsPage({ searchParams }: {
  searchParams: Promise<{ invitationStatus?: string }>;
}) {
  const hosted = hostedMode();
  const canManageProviders = hosted ? Boolean(await getHostedInvitationAdmin()) : localRead({ headers: await headers() });
  if (!canManageProviders) return <SettingsPanel hosted={hosted} />;
  let providerControl;
  try { providerControl = { providers: await readProviderControls() }; }
  catch { providerControl = { providers: [], error: 'Could not load streaming provider settings.' }; }

  if (!hosted) return <SettingsPanel hosted={hosted} providerControl={providerControl} />;
  const { invitationStatus } = await searchParams;
  return <SettingsPanel hosted={hosted} invitationSection={
    <InvitationsSection status={invitationStatus} configured={invitationMailConfigured()} />
  } providerControl={providerControl} />;
}
