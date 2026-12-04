import { IPasswordHasherPort } from '../ports/password-hasher.port';

const decoyHashes = new WeakMap<IPasswordHasherPort, Promise<string>>();

/**
 * Spends on an unknown e-mail the same password verification a known one
 * costs, so the login answers in the same time whether the account exists.
 *
 * The decoy hash is produced once per hasher, by the hasher itself, so it
 * carries exactly the parameters (and therefore the cost) of a real one. The
 * outcome is irrelevant and any failure is swallowed: the caller refuses the
 * login with the usual `InvalidCredentialsError` either way.
 */
export async function verifyAgainstDecoyHash(
  passwordHasher: IPasswordHasherPort,
  password: string,
): Promise<void> {
  try {
    let decoyHash = decoyHashes.get(passwordHasher);

    if (!decoyHash) {
      decoyHash = passwordHasher.hash('hockpay-unknown-account-decoy');
      decoyHashes.set(passwordHasher, decoyHash);
      decoyHash.catch(() => decoyHashes.delete(passwordHasher));
    }

    await passwordHasher.verify(password, await decoyHash);
  } catch {
    // The decoy only exists to burn time; it has no answer to give.
  }
}
