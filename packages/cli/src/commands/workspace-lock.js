import fs from "node:fs";
import { open, readFile, unlink } from "node:fs/promises";

/**
 * @param {string} lockPath
 * @param {{ onInterrupt?: () => void }} [context]
 */
export async function acquireWorkspaceLock(lockPath, context = {}) {
  while (true) {
    try {
      const handle = await open(lockPath, "wx");
      await handle.write(String(process.pid));
      await handle.close();
      const release = () => {
        try {
          fs.unlinkSync(lockPath);
        } catch {
          /* already released */
        }
      };
      const onInterrupt = () => {
        release();
        context.onInterrupt?.();
      };
      process.once("SIGINT", onInterrupt);
      return () => {
        process.removeListener("SIGINT", onInterrupt);
        release();
      };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const owner = Number.parseInt((await readFile(lockPath, "utf8")).trim(), 10);
      if (Number.isInteger(owner)) {
        try {
          process.kill(owner, 0);
          throw new Error(
            `Another instance of Chekr is already running in this workspace (Process ID: ${owner}).`,
          );
        } catch (probeError) {
          if (probeError.message.startsWith("Another instance")) throw probeError;
        }
      }
      await unlink(lockPath).catch(() => {});
    }
  }
}
