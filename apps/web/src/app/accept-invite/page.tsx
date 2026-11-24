"use client";

import { api } from '@/lib/api';
import { SetPasswordScreen } from '@/components/auth/set-password-screen';

export default function AcceptInvitePage() {
  return (
    <SetPasswordScreen
      title="Set your password"
      intro="Your account is ready. Choose a password to finish setting it up."
      submitLabel="Set password and sign in"
      submit={api.acceptInvite}
    />
  );
}
