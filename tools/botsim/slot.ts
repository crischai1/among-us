import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SLOTS = [0, 1].map((i) => join(tmpdir(), `botsim-slot-${i}`));

/** Wait for one of the machine's two places. Returns the function that gives it back. */
export async function slot(): Promise<() => void> {
  for (;;) {
    for (const dir of SLOTS) {
      try {
        mkdirSync(dir);
        writeFileSync(join(dir, 'pid'), String(process.pid));
        const free = () => rmSync(dir, { recursive: true, force: true });
        process.on('exit', free);
        return () => {
          process.off('exit', free);
          free();
        };
      } catch {
        // Taken. Unless whoever took it is gone.
        try {
          process.kill(Number(readFileSync(join(dir, 'pid'), 'utf8')), 0);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'ESRCH') rmSync(dir, { recursive: true, force: true });
        }
      }
    }
    await new Promise((r) => setTimeout(r, 300 + Math.random() * 300));
  }
}
