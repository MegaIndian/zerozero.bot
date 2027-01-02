import { homedir } from 'node:os';
import { posix } from 'node:path';

// Desktop launchers often start without the shell profile. Never add the working directory.
export function cliPath(platform = process.platform, path = process.env.PATH, home = homedir()) {
  if (platform === 'win32') return path;
  const dirs = (path || '').split(':').filter(dir => dir.startsWith('/'));
  if (platform === 'darwin') dirs.push('/opt/homebrew/bin');
  dirs.push('/usr/local/bin', '/usr/bin', '/bin', posix.join(home, '.local', 'bin'));
  return [...new Set(dirs)].join(':');
}
