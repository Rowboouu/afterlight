'use client';

import { useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import PasswordChecklist from '@/components/profile/PasswordChecklist';
import { newPasswordError, newPasswordMessages } from '@/lib/login';

const steps = [
  { id: 'account', label: 'Account', heading: 'Choose a username', description: 'You can sign in with your username or email address.' },
  { id: 'avatar', label: 'Avatar', heading: 'Pick an avatar', description: 'You can keep the default or choose a portrait.' },
  { id: 'password', label: 'Password', heading: 'Set your password', description: null },
] as const;

const subscribe = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

type WizardFields = Record<(typeof steps)[number]['id'], ReactNode>;

export default function OnboardingWizard({ preview = false, ...fields }: WizardFields & { preview?: boolean }) {
  const enhanced = useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
  const [active, setActive] = useState(0);
  const [direction, setDirection] = useState<'forward' | 'back'>();
  const [passwordError, setPasswordError] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [previewComplete, setPreviewComplete] = useState(false);
  const last = active === steps.length - 1;

  function goTo(index: number, invalidInput?: HTMLInputElement) {
    setPasswordError('');
    setDirection(index > active ? 'forward' : 'back');
    setActive(index);
    requestAnimationFrame(() => {
      if (invalidInput) invalidInput.reportValidity();
      else document.getElementById(`onboarding-heading-${steps[index].id}`)?.focus({ preventScroll: true });
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    if (preview) event.preventDefault();
    if (!enhanced) return;
    const form = event.currentTarget;
    const panel = form.querySelector(`#onboarding-step-${steps[active].id}`);
    const inputs = last ? form.querySelectorAll('input') : panel?.querySelectorAll('input') ?? [];
    const invalid = Array.from(inputs).find(input => input.willValidate && !input.validity.valid);

    if (invalid) {
      event.preventDefault();
      const index = steps.findIndex(step => invalid.closest(`#onboarding-step-${step.id}`));
      if (index >= 0 && index !== active) goTo(index, invalid);
      else invalid.reportValidity();
      return;
    }

    if (!last) {
      event.preventDefault();
      goTo(active + 1);
      return;
    }

    const values = new FormData(form);
    const password = String(values.get('password') ?? '');
    const policyError = newPasswordError(password);
    const error = policyError ? newPasswordMessages[policyError]
      : password !== values.get('confirmPassword') ? 'The passwords do not match.' : '';
    if (error) {
      event.preventDefault();
      setPasswordError(error);
      const field = form.elements.namedItem(policyError ? 'password' : 'confirmPassword');
      if (field instanceof HTMLInputElement) field.focus();
      return;
    }
    if (preview) setPreviewComplete(true);
  }

  return (
    <>
      <ol className="onboarding-stepper" aria-label="Account setup steps">
        {steps.map((step, index) => (
          <li key={step.id} aria-current={active === index ? 'step' : undefined} data-complete={index < active || undefined}>
            <span className="onboarding-step-marker" aria-hidden="true">
              {index < active ? <Check size={18} strokeWidth={3} /> : null}
            </span>
            <span>{step.label}</span>
          </li>
        ))}
      </ol>
      <form className="auth-form onboarding-form" action={preview ? undefined : '/auth/onboarding'} method="post"
        data-direction={direction} noValidate={enhanced} onSubmit={submit} onInput={event => {
          const input = event.target;
          if (!(input instanceof HTMLInputElement)) return;
          if (input.name === 'password') setPassword(input.value);
          else if (input.name === 'confirmPassword') setConfirmation(input.value);
          else return;
          setPasswordError('');
          setPreviewComplete(false);
        }}>
        {steps.map((step, index) => (
          <section key={step.id} className="onboarding-step" id={`onboarding-step-${step.id}`}
            aria-labelledby={`onboarding-heading-${step.id}`} hidden={enhanced && active !== index}>
            <h2 className="onboarding-step-heading" id={`onboarding-heading-${step.id}`} tabIndex={-1}>{step.heading}</h2>
            {step.description ? <p className="onboarding-step-intro">{step.description}</p> : null}
            {fields[step.id]}
            {step.id === 'password' ? <div className="col-span-full">
              <PasswordChecklist id="onboarding-password-checklist" password={password} confirmation={confirmation} />
            </div> : null}
          </section>
        ))}
        {passwordError ? <p className="auth-error" role="alert">{passwordError}</p> : null}
        <div className="onboarding-actions">
          {enhanced && active > 0 ? <button className="onboarding-back" type="button" onClick={() => goTo(active - 1)}>Back</button> : null}
          <button type="submit" disabled={preview && !enhanced}>{enhanced && !last ? 'Continue' : 'Create account'}</button>
        </div>
        {previewComplete ? <p className="auth-notice" role="status">Preview complete. No account was created.</p> : null}
      </form>
    </>
  );
}
