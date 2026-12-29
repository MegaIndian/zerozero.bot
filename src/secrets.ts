// Stores sign-in tokens in the operating system's own password store, never in a
// plain file and never in the project folder:
//   macOS   -> Keychain (`security` command)
//   Windows -> a file encrypted with Windows DPAPI (only your Windows account can read it)
//   Linux   -> Secret Service (`secret-tool`), legacy files remain readable
// Tokens never leave the local server process; the chat screen never sees them.
import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dataDir } from './settings.ts';

// Tests set ZZB_SECRET_SERVICE so they never touch your real sign-ins (old or new name).
const TEST_SERVICE = process.env.ZZB_SECRET_SERVICE;
const SERVICE = TEST_SERVICE || 'ZeroZeroBot';
// Keychain / keyring name used before the app was called zerozero.bot.
const OLD_SERVICE = TEST_SERVICE ? `${TEST_SERVICE}-old` : 'OpenStreamBot';

function run(cmd: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(cmd, args, { maxBuffer: 1024 * 1024, windowsHide: true }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout.toString());
    });
    if (input !== undefined) {
      child.stdin?.on('error', reject);
      child.stdin?.end(input);
    }
  });
}

const PS = ['-NoProfile', '-NonInteractive', '-Command'];
const PS_PROTECT =
  "Add-Type -AssemblyName System.Security; $s=[Console]::In.ReadToEnd(); " +
  "[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($s),$null,'CurrentUser'))";
const PS_UNPROTECT =
  "Add-Type -AssemblyName System.Security; $s=[Console]::In.ReadToEnd().Trim(); " +
  "[Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($s),$null,'CurrentUser'))";

const fileFor = (account: string, ext: string) => join(dataDir(), `${account}-token.${ext}`);

export async function saveSecret(account: string, value: string): Promise<void> {
  if (process.platform === 'darwin') {
    // The failed command's own message would contain the secret.
    await run('security', ['add-generic-password', '-U', '-s', SERVICE, '-a', account, '-w', value]).catch(() => {
      throw new Error("Could not save it in this Mac's Keychain. Unlock the Keychain and try again.");
    });
    return;
  }
  await mkdir(dataDir(), { recursive: true });
  if (process.platform === 'win32') {
    const sealed = await run('powershell.exe', [...PS, PS_PROTECT], value);
    await writeFile(fileFor(account, 'dpapi'), sealed.trim(), 'utf8');
    return;
  }
  try {
    await run('secret-tool', ['store', `--label=${SERVICE} ${account}`, 'service', SERVICE, 'account', account], value);
  } catch {
    throw new Error('Could not save to the Linux keyring. Install secret-tool and unlock your keyring, then try again.');
  }
}

// Moves a sign-in saved under the old name over to the new one, once.
async function loadOldSecret(account: string): Promise<string | null> {
  try {
    let value = '';
    if (process.platform === 'darwin') {
      value = (await run('security', ['find-generic-password', '-s', OLD_SERVICE, '-a', account, '-w'])).trim();
    } else if (process.platform !== 'win32') {
      value = (await run('secret-tool', ['lookup', 'service', OLD_SERVICE, 'account', account])).trim();
    }
    if (!value) return null;
    await saveSecret(account, value);
    if (process.platform === 'darwin') {
      await run('security', ['delete-generic-password', '-s', OLD_SERVICE, '-a', account]).catch(() => {});
    } else {
      await run('secret-tool', ['clear', 'service', OLD_SERVICE, 'account', account]).catch(() => {});
    }
    return value;
  } catch {
    return null;
  }
}

export async function loadSecret(account: string): Promise<string | null> {
  return (await loadCurrentSecret(account)) ?? (await loadOldSecret(account));
}

// New credentials must never consult legacy plain files on Linux.
export const loadProtectedSecret = (account: string) => loadCurrentSecret(account, false);

async function loadCurrentSecret(account: string, legacy = true): Promise<string | null> {
  try {
    if (process.platform === 'darwin') {
      return (await run('security', ['find-generic-password', '-s', SERVICE, '-a', account, '-w'])).trim() || null;
    }
    if (process.platform === 'win32') {
      const sealed = await readFile(fileFor(account, 'dpapi'), 'utf8');
      return (await run('powershell.exe', [...PS, PS_UNPROTECT], sealed)).trim() || null;
    }
    try {
      return (await run('secret-tool', ['lookup', 'service', SERVICE, 'account', account])).trim() || null;
    } catch {
      return legacy ? (await readFile(fileFor(account, 'json'), 'utf8')).trim() || null : null;
    }
  } catch {
    return null;
  }
}

export async function deleteSecret(account: string): Promise<void> {
  try {
    if (process.platform === 'darwin') {
      await run('security', ['delete-generic-password', '-s', SERVICE, '-a', account]);
    } else if (process.platform === 'win32') {
      await rm(fileFor(account, 'dpapi'), { force: true });
    } else {
      await run('secret-tool', ['clear', 'service', SERVICE, 'account', account]).catch(() => {});
      await rm(fileFor(account, 'json'), { force: true });
    }
  } catch {
    /* already gone */
  }
}
