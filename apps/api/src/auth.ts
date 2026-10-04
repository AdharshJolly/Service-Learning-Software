import argon2 from 'argon2';

export type UserRole = 'STUDENT' | 'FACULTY' | 'ADMIN';

// Passwords: Argon2id. (Session tokens are a separate mechanism — see security/tokens.ts.)
export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id });
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | undefined;
/** Burn comparable CPU time when the account does not exist, to blunt timing-based user enumeration. */
export async function verifyAgainstDummy(password: string): Promise<void> {
  dummyHash ??= hashPassword('dummy-password-for-timing-equalisation');
  await verifyPassword(await dummyHash, password);
}
