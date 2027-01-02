import { ExtensionContext, extensionBridge } from 'asyar-sdk/worker';
import type { IFeedbackService, ILogService, IShellService } from 'asyar-sdk/contracts';
import manifest from '../manifest.json';
import { execBrew, getOutdatedPackages, resolveBrewBinary } from './brew';

const context = new ExtensionContext();
context.setExtensionId(manifest.id);
extensionBridge.registerManifest(manifest);

const log = context.getService<ILogService>('log');
const shell = context.getService<IShellService>('shell');
const feedback = context.getService<IFeedbackService>('feedback');

context.registerCommand('upgrade-all', {
  execute: async () => {
    const preferredPath = context.preferences.values.brewPath as string | undefined;
    const progress = await feedback.showProgress({
      title: 'Checking outdated Homebrew packages...',
    });

    try {
      const brewBin = await resolveBrewBinary(shell, preferredPath);
      const outdated = (await getOutdatedPackages(shell, brewBin)).filter((p) => !p.pinned);

      if (outdated.length === 0) {
        await progress.succeed('All Homebrew packages are up to date');
        await feedback.showHUD('All Homebrew packages are up to date');
        return { upgraded: 0 };
      }

      await progress.update({
        title: `Upgrading ${outdated.length} package${outdated.length === 1 ? '' : 's'}...`,
        completed: 0,
        total: outdated.length,
      });

      let completed = 0;
      const result = await execBrew(shell, brewBin, ['upgrade'], {
        background: true,
        onOutput: (line) => {
          if (line.startsWith('==> Upgrading ')) {
            completed = Math.min(completed + 1, outdated.length);
            void progress.update({
              title: line.replace('==> ', ''),
              completed,
              total: outdated.length,
            });
          }
        },
      });

      if (result.exitCode === 0) {
        const msg = `Upgraded ${outdated.length} Homebrew package${outdated.length === 1 ? '' : 's'}`;
        await progress.succeed(msg);
        await feedback.showHUD(msg);
        return { upgraded: outdated.length };
      }

      const detail = result.stderr.trim() || result.stdout.trim() || 'brew upgrade failed';
      await progress.fail('Homebrew upgrade failed', detail);
      throw new Error(detail);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log?.error(`upgrade-all failed: ${message}`);
      await progress.fail('Homebrew upgrade failed', message);
      throw err;
    }
  },
});
