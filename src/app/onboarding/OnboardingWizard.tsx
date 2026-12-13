'use client';

import { useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { minimumPasswordLength } from '@/lib/login';

const steps = [
  { id: 'account', label: 'Account', heading: 'Choose a username', description: 'You can sign in with your username or email address.' },
  { id: 'avatar', label: 'Avatar', heading: 'Pick an avatar', description: 'You can keep the default or choose a portrait.' },
  { id: 'password', label: 'Password', heading: 'Set your password', description: `Use at least ${minimumPasswordLength} characters and confirm your new password.` },
] as const;

const subscribe = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

type WizardFields = Record<(typeof steps)[number]['id'], ReactNode>;

export default function OnboardingWizard(fields: WizardFields) {
  const enhanced = useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
  const [active, setActive] = useState(0);
  const [passwordError, setPasswordError] = useState('');
  const last = active === steps.length - 1;

  function goTo(index: number, invalidInput?: HTMLInputElement) {
    setPasswordError('');
    setActive(index);
    requestAnimationFrame(() => {
      if (invalidInput) invalidInput.reportValidity();
      else document.getElementById(`onboarding-heading-${steps[index].id}`)?.focus();
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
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
    const invalidLength = [...password].length < minimumPasswordLength || new TextEncoder().encode(password).length > 72;
    const error = invalidLength ? `Use at least ${minimumPasswordLength} characters and at most 72 bytes for your password.`
      : password !== values.get('confirmPassword') ? 'The passwords do not match.' : '';
    if (error) {
      event.preventDefault();
      setPasswordError(error);
      const field = form.elements.namedItem(invalidLength ? 'password' : 'confirmPassword');
      if (field instanceof HTMLInputElement) field.focus();
    }
  }

  return (
    <>
      <ol className="onboarding-stepper" aria-label="Account setup steps">
        {steps.map((step, index) => (
          <li key={step.id} aria-current={active === index ? 'step' : undefined} data-complete={index < active || undefined}>
            <span className="onboarding-step-number">{index + 1}</span>
            <span>{step.label}</span>
          </li>
        ))}
      </ol>
      <form className="auth-form onboarding-form" action="/auth/onboarding" method="post"
        noValidate={enhanced} onSubmit={submit} onInput={passwordError ? () => setPasswordError('') : undefined}>
        {steps.map((step, index) => (
          <section key={step.id} className="onboarding-step" id={`onboarding-step-${step.id}`}
            aria-labelledby={`onboarding-heading-${step.id}`} hidden={enhanced && active !== index}>
            <h2 className="onboarding-step-heading" id={`onboarding-heading-${step.id}`} tabIndex={-1}>{step.heading}</h2>
            <p className="onboarding-step-intro">{step.description}</p>
            {fields[step.id]}
          </section>
        ))}
        {passwordError ? <p className="auth-error" role="alert">{passwordError}</p> : null}
        <div className="onboarding-actions">
          {enhanced && active > 0 ? <button className="onboarding-back" type="button" onClick={() => goTo(active - 1)}>Back</button> : null}
          <button type="submit">{enhanced && !last ? 'Continue' : 'Create account'}</button>
        </div>
      </form>
    </>
  );
}
