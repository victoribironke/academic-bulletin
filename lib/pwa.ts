/**
 * The installable app's switch (site restructure, Stage 2, December 2, 2026):
 * on unless the Super Administrator turns it off in Site Settings, which
 * removes the service worker and its files from every device on its next
 * visit. The build is this deployment's commit, so an open page can tell
 * when a newer version is live.
 */
import prisma from "@/lib/prisma";

export const PWA_SETTING_KEY = "pwa:enabled";

export async function pwaEnabled(): Promise<boolean> {
  const row = await prisma.appSetting.findUnique({ where: { key: PWA_SETTING_KEY } });
  return row ? row.value !== false : true;
}

export async function setPwaEnabled(enabled: boolean, actorId: string): Promise<boolean> {
  await prisma.appSetting.upsert({
    where: { key: PWA_SETTING_KEY },
    create: { key: PWA_SETTING_KEY, value: enabled, updatedById: actorId },
    update: { value: enabled, updatedById: actorId },
  });
  return enabled;
}

export const currentBuild = () => process.env.RAILWAY_GIT_COMMIT_SHA ?? process.env.NEXT_PUBLIC_BUILD_ID ?? "dev";
