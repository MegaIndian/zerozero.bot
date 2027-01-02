// Runs before every test file (npm test): a throwaway settings folder, so tests never
// read or change the real app's settings, sign-ins or history.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.ZEROZERO_BOT_DATA = mkdtempSync(join(tmpdir(), 'zzb-test-'));
process.env.ZZB_SECRET_SERVICE = 'ZeroZeroBotTest';
process.env.ZZB_OBS_CONFIG = join(process.env.ZEROZERO_BOT_DATA, 'obs-fixture');
