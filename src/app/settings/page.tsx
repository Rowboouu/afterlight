import SettingsPanel from '@/components/settings/SettingsPanel';
import { hostedMode } from '@/server/hosted/config';

export const metadata = { title: 'Settings | Afterlight', description: 'Playback, library and local media settings.' };

export default function SettingsPage() { return <SettingsPanel hosted={hostedMode()} />; }
