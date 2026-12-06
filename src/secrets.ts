// Stores sign-in tokens in the operating system's own password store, never in a
// plain file and never in the project folder:
//   macOS   -> Keychain (`security` command)
//   Windows -> a file encrypted with Windows DPAPI (only your Windows account can read it)
//   Linux   -> Secret Service (`secret-tool`), or a file only you can read if that's missing
// Tokens never leave the local server process; the chat screen never sees them.
import { execFile } from 'node:child_process';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dataDir } from './settings.ts';

const SERVICE = 'OpenStreamBot'; // Old name kept on purpose: saved sign-ins are stored under it.

function run(cmd: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(cmd, args, { maxBuffer: 1024 * 1024, windowsHide: true }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout.toString());
    });
    if (input !== undefined) child.stdin?.end(input);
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
    await run('security', ['add-generic-password', '-U', '-s', SERVICE, '-a', account, '-w', value]);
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
    console.warn('No Linux keyring (secret-tool) found; storing the sign-in in a file only your user can read.');
    const f = fileFor(account, 'json');
    await writeFile(f, value, { encoding: 'utf8', mode: 0o600 });
    await chmod(f, 0o600);
  }
}

export async function loadSecret(account: string): Promise<string | null> {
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
      return (await readFile(fileFor(account, 'json'), 'utf8')).trim() || null;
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
