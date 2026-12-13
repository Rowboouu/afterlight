import Image from 'next/image';
import { CircleUserRound } from 'lucide-react';
import { profileAvatars, type AvatarId } from '@/lib/profile';
import './profile.css';

type AvatarPickerProps = {
  name: string;
  value?: AvatarId | null;
  onChange?: (value: AvatarId | null) => void;
  disabled?: boolean;
  emptyValue?: string;
};

export default function AvatarPicker({ name, value, onChange, disabled = false, emptyValue = '' }: AvatarPickerProps) {
  const controlled = value !== undefined;
  const currentValue = value === null ? emptyValue : value;
  return <div className="avatar-grid" role="radiogroup" aria-label="Profile avatar">
    <label className="avatar-choice">
      <input
        type="radio"
        name={name}
        value={emptyValue}
        checked={controlled ? currentValue === emptyValue : undefined}
        defaultChecked={controlled ? undefined : true}
        onChange={onChange ? () => onChange(null) : undefined}
        disabled={disabled}
      />
      <span className="avatar-art avatar-placeholder" aria-hidden="true"><CircleUserRound size={36} /></span>
      <span className="avatar-label">Default</span>
    </label>
    {profileAvatars.map((avatar) => <label className="avatar-choice" key={avatar.id}>
      <input
        type="radio"
        name={name}
        value={avatar.id}
        checked={controlled ? currentValue === avatar.id : undefined}
        onChange={onChange ? () => onChange(avatar.id) : undefined}
        disabled={disabled}
      />
      <span className="avatar-art"><Image src={avatar.src} alt="" width={74} height={74} unoptimized /></span>
      <span className="avatar-label">{avatar.label}</span>
    </label>)}
  </div>;
}
