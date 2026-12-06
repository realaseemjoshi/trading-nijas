import fs from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseState } from './types.ts';
import {
  DEFAULT_XP_RULES,
  INITIAL_INSTRUMENT_CATALOG,
  SEED_ACADEMY_CHALLENGES,
  SEED_ACHIEVEMENTS,
  SEED_CHANNELS,
  SEED_COURSES,
  SEED_LESSONS,
  createInitialSeedState,
} from './seed.ts';

let storeFilePath = path.resolve(process.cwd(), '.data', 'keepline-store.json');
let cachedState: DatabaseState | null = null;
let writeQueue: Promise<unknown> = Promise.resolve();

export function configureStorePath(customPath: string): void {
  const resolved = path.resolve(customPath);
  storeFilePath = resolved;
  cachedState = null;
}

export const SUPER_ADMIN_EMAILS = new Set([
  'joshiaseem6@gmail.com',
  'sojasnayak@gmail.com',
]);

async function ensureStoreLoaded(): Promise<DatabaseState> {
  if (cachedState) {
    return cachedState;
  }
  const dir = path.dirname(storeFilePath);
  await fs.mkdir(dir, { recursive: true });

  try {
    const raw = await fs.readFile(storeFilePath, 'utf8');
    const parsed = JSON.parse(raw) as DatabaseState;
    const defaults = createInitialSeedState();

    // Always start market instruments cleanly from catalog without preserving legacy fake candles
    const freshInstruments = INITIAL_INSTRUMENT_CATALOG.map((item) => ({
      ...item,
      candles: [],
    }));

    const needsSchemaV2Migration = (parsed.schemaVersion ?? 1) < 2;

    const mergedCourses =
      needsSchemaV2Migration || !parsed.courses?.length || parsed.courses.length < SEED_COURSES.length
        ? SEED_COURSES
        : parsed.courses;

    const mergedLessons =
      needsSchemaV2Migration || !parsed.lessons?.length || parsed.lessons.length < SEED_LESSONS.length
        ? SEED_LESSONS
        : parsed.lessons;

    const mergedAchievements =
      needsSchemaV2Migration || !parsed.achievements?.length || parsed.achievements.length < SEED_ACHIEVEMENTS.length
        ? SEED_ACHIEVEMENTS
        : parsed.achievements;

    const mergedChannels =
      needsSchemaV2Migration || !parsed.channels?.length || parsed.channels.length < SEED_CHANNELS.length
        ? SEED_CHANNELS
        : parsed.channels;

    // Ensure designated super admins remain super_admin once emailVerified is true
    const migratedUsers = (parsed.users ?? []).map((u) => {
      if (u.emailVerified && SUPER_ADMIN_EMAILS.has(u.email.toLowerCase())) {
        return { ...u, role: 'super_admin' as const };
      }
      return u;
    });

    cachedState = {
      ...defaults,
      ...parsed,
      schemaVersion: 2,
      users: migratedUsers,
      courses: mergedCourses,
      lessons: mergedLessons,
      drills: parsed.drills?.length ? parsed.drills : defaults.drills,
      missions: parsed.missions?.length ? parsed.missions : defaults.missions,
      achievements: mergedAchievements,
      channels: mergedChannels,
      xpRules: parsed.xpRules ? { ...DEFAULT_XP_RULES, ...parsed.xpRules } : DEFAULT_XP_RULES,
      academyChallenges: parsed.academyChallenges?.length
        ? parsed.academyChallenges
        : SEED_ACADEMY_CHALLENGES,
      timedChallenges: parsed.timedChallenges ?? [],
      challengeClaims: parsed.challengeClaims ?? [],
      videoCourses: parsed.videoCourses ?? [],
      courseModules: parsed.courseModules ?? [],
      courseLessons: parsed.courseLessons ?? [],
      courseVideoAssets: parsed.courseVideoAssets ?? [],
      courseEnrollments: parsed.courseEnrollments ?? [],
      payments: parsed.payments ?? [],
      coursePurchases: parsed.coursePurchases ?? [],
      refunds: parsed.refunds ?? [],
      courseWaitlist: parsed.courseWaitlist ?? [],
      globalChatMessages: parsed.globalChatMessages ?? [],
      chatModerationActions: parsed.chatModerationActions ?? [],
      userBlocks: parsed.userBlocks ?? [],
      leaderboardSnapshots: parsed.leaderboardSnapshots ?? [],
      instruments: freshInstruments,
    };

    if (needsSchemaV2Migration) {
      await persistAtomic(cachedState);
    }

    return cachedState;
  } catch (err: unknown) {
    const isMissing = (err as NodeJS.ErrnoException)?.code === 'ENOENT';
    if (!isMissing) {
      throw err;
    }
    const seeded = createInitialSeedState();
    cachedState = seeded;
    await persistAtomic(seeded);
    return seeded;
  }
}

async function persistAtomic(state: DatabaseState): Promise<void> {
  const dir = path.dirname(storeFilePath);
  await fs.mkdir(dir, { recursive: true });
  const tempPath = `${storeFilePath}.${process.pid}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(state, null, 2), 'utf8');
  await fs.rename(tempPath, storeFilePath);
}

export async function readState(): Promise<DatabaseState> {
  return ensureStoreLoaded();
}

export function updateState<T>(
  mutator: (draft: DatabaseState) => T | Promise<T>
): Promise<T> {
  const task = writeQueue.then(async () => {
    const state = await ensureStoreLoaded();
    const snapshot = structuredClone(state);
    const result = await mutator(snapshot);
    await persistAtomic(snapshot);
    cachedState = snapshot;
    return result;
  });

  writeQueue = task.catch(() => undefined);
  return task;
}

export function appendAuditLog(
  draft: DatabaseState,
  entry: { userId?: string; action: string; resource: string; details: string }
): void {
  draft.auditLogs.unshift({
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    userId: entry.userId,
    action: entry.action,
    resource: entry.resource,
    details: entry.details,
    createdAt: new Date().toISOString(),
  });
  if (draft.auditLogs.length > 1000) {
    draft.auditLogs.length = 1000;
  }
}
