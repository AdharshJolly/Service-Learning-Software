"use client";

import { api } from '@/lib/api';
import { SetPasswordScreen } from '@/components/auth/set-password-screen';

export default function ResetPasswordPage() {
  return (
    <SetPasswordScreen
      title="Reset your password"
      intro="Choose a new password. You will be signed out of other devices."
      submitLabel="Reset password and sign in"
      submit={api.resetPassword}
    />
  );
}
