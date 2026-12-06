import express, { Router } from 'express';
import {
  savePrivateMediaBuffer,
  signMediaPlaybackUrl,
  validateAndSanitizeMediaUpload,
} from './courseMediaService.ts';
import { AuthenticatedRequest, requireAuth, requireRole } from './security.ts';
import { appendAuditLog, readState, updateState } from './store.ts';
import { computePortfolioSnapshot } from './tradingEngine.ts';
import type { UserRole, VideoCourseStatus } from './types.ts';

const ADMIN_VIEW_ROLES: UserRole[] = [
  'super_admin',
  'admin',
  'course_manager',
  'community_moderator',
  'support_staff',
  'moderator',
];

const COURSE_ADMIN_ROLES: UserRole[] = ['super_admin', 'admin', 'course_manager'];
const USER_ADMIN_ROLES: UserRole[] = ['super_admin', 'admin', 'support_staff'];
const MODERATOR_ROLES: UserRole[] = ['super_admin', 'admin', 'community_moderator', 'moderator'];
const ASSIGNABLE_ROLES: UserRole[] = [
  'member',
  'support_staff',
  'community_moderator',
  'course_manager',
  'admin',
  'super_admin',
];

export function createAdminRouter(): Router {
  const router = Router();

  // Strictly block legacy self-claim elevation endpoint
  router.post('/admin/claim', requireAuth, (_req, res) => {
    res.status(403).json({
      error:
        'Self-grant admin elevation is disabled. Only an existing Super Admin can assign elevated roles.',
    });
  });

  // Comprehensive Admin Analytics (User, Course, Financial strictly separated by currency, real totals only)
  router.get(
    '/admin/analytics',
    requireAuth,
    requireRole(...ADMIN_VIEW_ROLES),
    async (_req, res) => {
      const state = await readState();
      const now = Date.now();
      const dayAgo = now - 24 * 60 * 60 * 1000;
      const weekAgo = now - 7 * 24 * 60 * 60 * 1000;
      const monthAgo = now - 30 * 24 * 60 * 60 * 1000;

      const todayRegs = state.users.filter((u) => Date.parse(u.createdAt) >= dayAgo).length;
      const weekRegs = state.users.filter((u) => Date.parse(u.createdAt) >= weekAgo).length;
      const monthRegs = state.users.filter((u) => Date.parse(u.createdAt) >= monthAgo).length;
      const activeUsers7d = new Set(
        state.sessions
          .filter((s) => Date.parse(s.lastUsedAt) >= weekAgo)
          .map((s) => s.userId)
      ).size;

      // Financial breakdown strictly separated by currency (zero when 0 captured sales)
      const currencies: ('INR' | 'USD')[] = ['INR', 'USD'];
      const financialByCurrency = Object.fromEntries(
        currencies.map((cur) => {
          const captured = state.payments.filter(
            (p) => p.currency === cur && p.status === 'captured'
          );
          const refunded = state.refunds.filter((r) => r.currency === cur);
          const pending = state.payments.filter(
            (p) => p.currency === cur && p.status === 'pending'
          );
          const grossMinor = captured.reduce((a, p) => a + p.grossAmountMinor, 0);
          const feesMinor = captured.reduce((a, p) => a + p.feeMinor, 0);
          const refundMinor = refunded.reduce((a, r) => a + r.amountMinor, 0);
          const netMinor = Math.max(0, grossMinor - feesMinor - refundMinor);

          return [
            cur,
            {
              grossMinor,
              feesMinor,
              refundMinor,
              netMinor,
              capturedCount: captured.length,
              refundCount: refunded.length,
              pendingCount: pending.length,
            },
          ];
        })
      );

      const publishedCourses = state.videoCourses.filter((c) => c.status === 'published');
      const draftCourses = state.videoCourses.filter((c) => c.status === 'draft');
      const activeEnrollments = state.courseEnrollments.filter((e) => e.status === 'active');

      const completionRates = publishedCourses.map((c) => {
        const lessonsCount = state.courseLessons.filter((l) => l.courseId === c.id).length;
        const enrolled = activeEnrollments.filter((e) => e.courseId === c.id);
        const avgPct =
          enrolled.length > 0 && lessonsCount > 0
            ? Math.round(
                (enrolled.reduce((acc, e) => acc + e.completedLessonIds.length / lessonsCount, 0) /
                  enrolled.length) *
                  100
              )
            : 0;
        return {
          courseId: c.id,
          title: c.title,
          enrollments: enrolled.length,
          avgCompletionPct: avgPct,
        };
      });

      res.json({
        userAnalytics: {
          totalUsers: state.users.length,
          todayRegistrations: todayRegs,
          weekRegistrations: weekRegs,
          monthRegistrations: monthRegs,
          activeUsers7d,
          verifiedUsers: state.users.filter((u) => u.emailVerified).length,
          suspendedUsers: state.users.filter((u) => u.status === 'suspended').length,
          waitlistSignups: state.courseWaitlist.length,
        },
        courseAnalytics: {
          publishedCount: publishedCourses.length,
          draftCount: draftCourses.length,
          totalEnrollments: activeEnrollments.length,
          completionByCourse: completionRates,
        },
        financialAnalytics: {
          byCurrency: financialByCurrency,
          recentPayments: state.payments.slice(0, 30),
          recentRefunds: state.refunds.slice(0, 20),
        },
      });
    }
  );

  // Overview + Paginated Users + Reports + Audit Logs
  router.get(
    '/admin/overview',
    requireAuth,
    requireRole(...ADMIN_VIEW_ROLES),
    async (req, res) => {
      const state = await readState();
      const q = String(req.query.q || '').trim().toLowerCase();
      const roleFilter = String(req.query.role || 'all');
      const statusFilter = String(req.query.status || 'all');
      const page = Math.max(1, Number(req.query.page || 1));
      const limit = Math.min(100, Math.max(5, Number(req.query.limit || 25)));

      const allUsers = state.users
        .map((u) => {
          const p = state.profiles.find((prof) => prof.userId === u.id);
          return {
            id: u.id,
            email: u.email,
            role: u.role,
            status: u.status,
            emailVerified: u.emailVerified,
            mfaEnabled: Boolean(u.mfaEnabled),
            mutedUntil: u.mutedUntil,
            createdAt: u.createdAt,
            handle: p?.handle ?? '',
            displayName: p?.displayName ?? '',
            level: p?.level ?? 1,
          };
        })
        .filter((u) => {
          const okQ =
            !q ||
            u.email.toLowerCase().includes(q) ||
            u.handle.toLowerCase().includes(q) ||
            u.displayName.toLowerCase().includes(q);
          const okRole = roleFilter === 'all' || u.role === roleFilter;
          const okStatus = statusFilter === 'all' || u.status === statusFilter;
          return okQ && okRole && okStatus;
        });

      const total = allUsers.length;
      const paged = allUsers.slice((page - 1) * limit, page * limit);

      res.json({
        users: paged,
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
        reports: state.reports.slice(0, 100),
        auditLogs: state.auditLogs.slice(0, 120),
        xpRules: state.xpRules,
        waitlist: state.courseWaitlist.slice(0, 100),
        counts: {
          users: state.users.length,
          orders: state.orders.length,
          trades: state.trades.length,
          posts: state.posts.length,
          openReports: state.reports.filter((r) => r.status === 'open').length,
          publishedCourses: state.videoCourses.filter((c) => c.status === 'published').length,
        },
      });
    }
  );

  // Detailed single-user admin inspector (no password hashes or session tokens exposed)
  router.get(
    '/admin/users/:id',
    requireAuth,
    requireRole(...USER_ADMIN_ROLES),
    async (req, res) => {
      const targetId = String(req.params.id);
      const state = await readState();
      const user = state.users.find((u) => u.id === targetId);
      if (!user) return res.status(404).json({ error: 'User not found.' });

      const profile = state.profiles.find((p) => p.userId === targetId);
      const snap = computePortfolioSnapshot(state, targetId);
      const lessonsCompleted = state.lessonProgress.filter(
        (lp) => lp.userId === targetId && lp.completed
      ).length;
      const achievementsUnlocked = state.userAchievements.filter(
        (ua) => ua.userId === targetId
      ).length;
      const purchases = state.coursePurchases.filter((cp) => cp.userId === targetId);
      const enrollments = state.courseEnrollments.filter((ce) => ce.userId === targetId);

      res.json({
        user: {
          id: user.id,
          email: user.email,
          role: user.role,
          status: user.status,
          emailVerified: user.emailVerified,
          mfaEnabled: Boolean(user.mfaEnabled),
          mutedUntil: user.mutedUntil,
          createdAt: user.createdAt,
        },
        profile,
        tradingStats: {
          equity: snap.equity,
          realizedPnl: snap.account.realizedPnl,
          closedTradesCount: snap.closedTradesCount,
          winRate: snap.winRate,
          resetCount: snap.account.resetCount,
        },
        learningStats: {
          lessonsCompleted,
          achievementsUnlocked,
        },
        purchases,
        enrollments,
      });
    }
  );

  // Suspend / Restore User
  router.patch(
    '/admin/users/:id/status',
    requireAuth,
    requireRole(...USER_ADMIN_ROLES),
    async (req: AuthenticatedRequest, res) => {
      const targetId = String(req.params.id);
      const status = req.body?.status;
      if (status !== 'active' && status !== 'suspended') {
        return res.status(400).json({ error: 'Invalid status.' });
      }
      if (targetId === req.authUser!.id && status === 'suspended') {
        return res.status(400).json({ error: 'You cannot suspend your own account.' });
      }

      const updated = await updateState((draft) => {
        const u = draft.users.find((x) => x.id === targetId);
        if (!u) return null;
        if (u.role === 'super_admin' && req.authUser!.role !== 'super_admin') {
          return 'forbidden_super_admin' as const;
        }
        u.status = status;
        u.updatedAt = new Date().toISOString();
        if (status === 'suspended') {
          draft.sessions = draft.sessions.filter((s) => s.userId !== targetId);
        }
        appendAuditLog(draft, {
          userId: req.authUser!.id,
          action: 'admin_user_status_changed',
          resource: 'users',
          details: `Set ${u.email} status to ${status}`,
        });
        return u;
      });
      if (updated === 'forbidden_super_admin') {
        return res.status(403).json({ error: 'Only a Super Admin can modify another Super Admin.' });
      }
      if (!updated) return res.status(404).json({ error: 'User not found.' });
      res.json({ ok: true });
    }
  );

  // Assign / Update User Role (Strictly Super Admin only)
  router.patch(
    '/admin/users/:id/role',
    requireAuth,
    requireRole('super_admin'),
    async (req: AuthenticatedRequest, res) => {
      const targetId = String(req.params.id);
      const role = req.body?.role as UserRole;
      if (!ASSIGNABLE_ROLES.includes(role)) {
        return res.status(400).json({ error: 'Unsupported role.' });
      }
      if (targetId === req.authUser!.id && role !== 'super_admin') {
        return res.status(400).json({ error: 'You cannot demote your own Super Admin account.' });
      }

      const updated = await updateState((draft) => {
        const u = draft.users.find((x) => x.id === targetId);
        if (!u) return null;
        const prevRole = u.role;
        u.role = role;
        u.updatedAt = new Date().toISOString();
        appendAuditLog(draft, {
          userId: req.authUser!.id,
          action: 'admin_user_role_updated',
          resource: 'users',
          details: `Changed ${u.email} role ${prevRole} -> ${role}`,
        });
        return { id: u.id, email: u.email, role: u.role };
      });
      if (!updated) return res.status(404).json({ error: 'User not found.' });
      res.json({ user: updated });
    }
  );

  // Configurable Academy XP Rules
  router.patch(
    '/admin/xp-rules',
    requireAuth,
    requireRole('super_admin', 'admin'),
    async (req: AuthenticatedRequest, res) => {
      const body = req.body || {};
      const updated = await updateState((draft) => {
        const fields = [
          'lessonCompletionXp',
          'timedChallengeXp',
          'chartDrillXp',
          'dailyChallengeXp',
          'weeklyChallengeXp',
          'journalReflectionXp',
          'strategyCreationXp',
          'backtestXp',
          'loginStreakBonusXp',
        ] as const;

        for (const key of fields) {
          if (body[key] !== undefined) {
            const num = Number(body[key]);
            if (Number.isFinite(num) && num >= 5 && num <= 2000) {
              draft.xpRules[key] = Math.round(num);
            }
          }
        }
        appendAuditLog(draft, {
          userId: req.authUser!.id,
          action: 'admin_xp_rules_updated',
          resource: 'xpRules',
          details: 'Updated configurable Academy XP reward parameters',
        });
        return draft.xpRules;
      });
      res.json({ xpRules: updated });
    }
  );

  // Moderation Queue (Posts, Comments, Global Chat Messages)
  router.patch(
    '/admin/reports/:id',
    requireAuth,
    requireRole(...MODERATOR_ROLES),
    async (req: AuthenticatedRequest, res) => {
      const reportId = String(req.params.id);
      const action = req.body?.action;
      if (action !== 'hide_target' && action !== 'dismiss') {
        return res.status(400).json({ error: 'Action must be hide_target or dismiss.' });
      }

      const updated = await updateState((draft) => {
        const rep = draft.reports.find((r) => r.id === reportId);
        if (!rep) return null;
        rep.status = action === 'hide_target' ? 'resolved' : 'dismissed';
        rep.reviewedBy = req.authUser!.id;
        if (action === 'hide_target') {
          if (rep.targetType === 'post') {
            const p = draft.posts.find((x) => x.id === rep.targetId);
            if (p) p.hidden = true;
          } else if (rep.targetType === 'comment') {
            const c = draft.comments.find((x) => x.id === rep.targetId);
            if (c) c.hidden = true;
          } else if (rep.targetType === 'chat_message') {
            const m = draft.globalChatMessages.find((x) => x.id === rep.targetId);
            if (m) {
              m.deleted = true;
              m.deletedBy = req.authUser!.id;
            }
          }
        }
        appendAuditLog(draft, {
          userId: req.authUser!.id,
          action: `moderation_${action}`,
          resource: 'reports',
          details: `Report ${reportId} (${rep.targetType}) -> ${rep.status}`,
        });
        return rep;
      });
      if (!updated) return res.status(404).json({ error: 'Report not found.' });
      res.json({ report: updated });
    }
  );

  // --- Admin Commercial Video Course Management ---
  router.get(
    '/admin/courses',
    requireAuth,
    requireRole(...COURSE_ADMIN_ROLES),
    async (req: AuthenticatedRequest, res) => {
      const state = await readState();
      const courses = state.videoCourses.map((c) => ({
        ...c,
        thumbnailUrl: c.thumbnailAssetId
          ? signMediaPlaybackUrl({
              assetId: c.thumbnailAssetId,
              userId: req.authUser!.id,
              ttlSeconds: 900,
            }).url
          : undefined,
        modules: state.courseModules
          .filter((m) => m.courseId === c.id)
          .sort((a, b) => a.sortOrder - b.sortOrder),
        lessons: state.courseLessons
          .filter((l) => l.courseId === c.id)
          .sort((a, b) => a.sortOrder - b.sortOrder),
        enrollmentsCount: state.courseEnrollments.filter(
          (e) => e.courseId === c.id && e.status === 'active'
        ).length,
      }));
      res.json({ courses });
    }
  );

  router.post(
    '/admin/courses',
    requireAuth,
    requireRole(...COURSE_ADMIN_ROLES),
    async (req: AuthenticatedRequest, res) => {
      const title = String(req.body?.title || '').trim();
      const subtitle = String(req.body?.subtitle || '').trim();
      const description = String(req.body?.description || '').trim();
      const instructorName = String(req.body?.instructorName || '').trim();
      const level =
        req.body?.level === 'Intermediate' || req.body?.level === 'Advanced'
          ? req.body.level
          : 'Foundational';
      const currency = req.body?.currency === 'USD' ? 'USD' : 'INR';
      const priceMinor = Math.max(0, Math.round(Number(req.body?.priceMinor ?? 0)));
      const discountPriceMinor =
        req.body?.discountPriceMinor !== undefined && req.body?.discountPriceMinor !== ''
          ? Math.max(0, Math.round(Number(req.body.discountPriceMinor)))
          : undefined;

      if (title.length < 3 || title.length > 100 || description.length < 10) {
        return res.status(400).json({
          error: 'Course title (3+ chars) and description (10+ chars) are required.',
        });
      }

      const course = await updateState((draft) => {
        const nowIso = new Date().toISOString();
        const id = `vcrs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const slug =
          title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') +
          '-' +
          id.slice(-4);
        const item = {
          id,
          slug,
          title,
          subtitle,
          description,
          instructorName: instructorName || 'Keepline Faculty',
          level: level as 'Foundational' | 'Intermediate' | 'Advanced',
          currency: currency as 'INR' | 'USD',
          priceMinor,
          discountPriceMinor,
          status: 'draft' as VideoCourseStatus,
          createdBy: req.authUser!.id,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        draft.videoCourses.unshift(item);
        appendAuditLog(draft, {
          userId: req.authUser!.id,
          action: 'admin_course_created',
          resource: 'videoCourses',
          details: `Created draft course "${title}" (${currency} ${priceMinor})`,
        });
        return item;
      });

      res.status(201).json({ course });
    }
  );

  router.patch(
    '/admin/courses/:id',
    requireAuth,
    requireRole(...COURSE_ADMIN_ROLES),
    async (req: AuthenticatedRequest, res) => {
      const courseId = String(req.params.id);
      const updated = await updateState((draft) => {
        const course = draft.videoCourses.find((c) => c.id === courseId);
        if (!course) return null;

        if (req.body?.title !== undefined) course.title = String(req.body.title).trim();
        if (req.body?.subtitle !== undefined) course.subtitle = String(req.body.subtitle).trim();
        if (req.body?.description !== undefined)
          course.description = String(req.body.description).trim();
        if (req.body?.instructorName !== undefined)
          course.instructorName = String(req.body.instructorName).trim();
        if (req.body?.currency === 'INR' || req.body?.currency === 'USD')
          course.currency = req.body.currency;
        if (req.body?.priceMinor !== undefined)
          course.priceMinor = Math.max(0, Math.round(Number(req.body.priceMinor)));
        if (req.body?.discountPriceMinor !== undefined) {
          course.discountPriceMinor =
            req.body.discountPriceMinor === null || req.body.discountPriceMinor === ''
              ? undefined
              : Math.max(0, Math.round(Number(req.body.discountPriceMinor)));
        }
        if (
          req.body?.status === 'draft' ||
          req.body?.status === 'published' ||
          req.body?.status === 'archived'
        ) {
          course.status = req.body.status;
          if (req.body.status === 'published' && !course.publishedAt) {
            course.publishedAt = new Date().toISOString();
          }
        }
        course.updatedAt = new Date().toISOString();
        appendAuditLog(draft, {
          userId: req.authUser!.id,
          action: 'admin_course_updated',
          resource: 'videoCourses',
          details: `Updated course ${course.id} (status=${course.status})`,
        });
        return course;
      });
      if (!updated) return res.status(404).json({ error: 'Course not found.' });
      res.json({ course: updated });
    }
  );

  // Add Module
  router.post(
    '/admin/courses/:id/modules',
    requireAuth,
    requireRole(...COURSE_ADMIN_ROLES),
    async (req: AuthenticatedRequest, res) => {
      const courseId = String(req.params.id);
      const title = String(req.body?.title || '').trim();
      const description = String(req.body?.description || '').trim();
      if (title.length < 2) {
        return res.status(400).json({ error: 'Module title required.' });
      }

      const mod = await updateState((draft) => {
        if (!draft.videoCourses.some((c) => c.id === courseId)) return null;
        const count = draft.courseModules.filter((m) => m.courseId === courseId).length;
        const item = {
          id: `cmod-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          courseId,
          title,
          description,
          sortOrder: count + 1,
        };
        draft.courseModules.push(item);
        return item;
      });
      if (!mod) return res.status(404).json({ error: 'Course not found.' });
      res.status(201).json({ module: mod });
    }
  );

  // Add Course Lesson
  router.post(
    '/admin/courses/:id/lessons',
    requireAuth,
    requireRole(...COURSE_ADMIN_ROLES),
    async (req: AuthenticatedRequest, res) => {
      const courseId = String(req.params.id);
      const moduleId = String(req.body?.moduleId || '').trim();
      const title = String(req.body?.title || '').trim();
      const description = String(req.body?.description || '').trim();
      const durationMinutes = Math.max(1, Math.round(Number(req.body?.durationMinutes ?? 10)));
      const isFreePreview = Boolean(req.body?.isFreePreview);
      const videoAssetId = req.body?.videoAssetId ? String(req.body.videoAssetId) : undefined;

      if (title.length < 2) {
        return res.status(400).json({ error: 'Lesson title required.' });
      }

      const lesson = await updateState((draft) => {
        if (!draft.videoCourses.some((c) => c.id === courseId)) return null;
        const count = draft.courseLessons.filter((l) => l.courseId === courseId).length;
        const item = {
          id: `cles-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          courseId,
          moduleId,
          title,
          description,
          durationMinutes,
          sortOrder: count + 1,
          isFreePreview,
          videoAssetId,
        };
        draft.courseLessons.push(item);
        return item;
      });
      if (!lesson) return res.status(404).json({ error: 'Course not found.' });
      res.status(201).json({ lesson });
    }
  );

  // Binary Upload for Course Thumbnails & Videos -> Stored Privately Outside DB
  router.post(
    '/admin/courses/:id/media',
    requireAuth,
    requireRole(...COURSE_ADMIN_ROLES),
    express.raw({ type: ['image/*', 'video/*', 'application/octet-stream'], limit: '46mb' }),
    async (req: AuthenticatedRequest, res) => {
      const courseId = String(req.params.id);
      const kind = req.query.kind === 'thumbnail' ? 'thumbnail' : 'video';
      const lessonId = req.query.lessonId ? String(req.query.lessonId) : undefined;
      const mimeType = String(
        req.headers['x-media-mime'] || req.headers['content-type'] || ''
      ).split(';')[0];
      const originalName = String(req.headers['x-media-filename'] || `upload.${kind === 'thumbnail' ? 'png' : 'mp4'}`);

      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const check = validateAndSanitizeMediaUpload({
        kind,
        mimeType,
        originalName,
        buffer,
      });
      if (!check.ok) {
        return res.status(400).json({ error: check.error });
      }

      const stateBefore = await readState();
      if (!stateBefore.videoCourses.some((c) => c.id === courseId)) {
        return res.status(404).json({ error: 'Course not found.' });
      }

      const assetId = `ast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const storageKey = await savePrivateMediaBuffer({
        courseId,
        assetId,
        ext: check.ext,
        buffer,
      });

      const saved = await updateState((draft) => {
        const course = draft.videoCourses.find((c) => c.id === courseId);
        if (!course) return null;
        const asset = {
          id: assetId,
          courseId,
          kind: kind as 'thumbnail' | 'video',
          originalName,
          mimeType,
          sizeBytes: buffer.byteLength,
          storageKey,
          uploadedBy: req.authUser!.id,
          createdAt: new Date().toISOString(),
        };
        draft.courseVideoAssets.unshift(asset);
        if (kind === 'thumbnail') {
          course.thumbnailAssetId = assetId;
          course.updatedAt = new Date().toISOString();
        }
        if (kind === 'video' && lessonId) {
          const les = draft.courseLessons.find(
            (l) => l.id === lessonId && l.courseId === courseId
          );
          if (les) les.videoAssetId = assetId;
        }
        appendAuditLog(draft, {
          userId: req.authUser!.id,
          action: 'admin_course_media_uploaded',
          resource: 'courseVideoAssets',
          details: `Uploaded private ${kind} (${mimeType}, ${buffer.byteLength} bytes) for course ${courseId}`,
        });
        return asset;
      });

      if (!saved) return res.status(404).json({ error: 'Course not found.' });
      res.status(201).json({
        asset: saved,
        signedPreviewUrl: signMediaPlaybackUrl({
          assetId: saved.id,
          userId: req.authUser!.id,
          ttlSeconds: 900,
        }).url,
      });
    }
  );

  // Grant or Revoke Course Enrollment manually
  router.post(
    '/admin/courses/:id/enrollments',
    requireAuth,
    requireRole(...COURSE_ADMIN_ROLES),
    async (req: AuthenticatedRequest, res) => {
      const courseId = String(req.params.id);
      const userId = String(req.body?.userId || '').trim();
      const status = req.body?.status === 'revoked' ? 'revoked' : 'active';

      const result = await updateState((draft) => {
        if (!draft.videoCourses.some((c) => c.id === courseId)) {
          return { error: 'Course not found.', status: 404 };
        }
        if (!draft.users.some((u) => u.id === userId)) {
          return { error: 'Target user not found.', status: 404 };
        }
        const nowIso = new Date().toISOString();
        let enr = draft.courseEnrollments.find(
          (e) => e.courseId === courseId && e.userId === userId
        );
        if (enr) {
          enr.status = status;
          enr.updatedAt = nowIso;
        } else {
          enr = {
            id: `enr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            courseId,
            userId,
            source: 'admin_grant',
            completedLessonIds: [],
            status,
            enrolledAt: nowIso,
            updatedAt: nowIso,
          };
          draft.courseEnrollments.unshift(enr);
        }
        appendAuditLog(draft, {
          userId: req.authUser!.id,
          action: `admin_enrollment_${status}`,
          resource: 'courseEnrollments',
          details: `Set enrollment ${status} for user ${userId} in course ${courseId}`,
        });
        return { enrollment: enr };
      });
      if ('error' in result) {
        return res.status(result.status ?? 400).json({ error: result.error });
      }
      res.json(result);
    }
  );

  // Admin Refund Ledger Recording
  router.post(
    '/admin/payments/:paymentId/refund',
    requireAuth,
    requireRole('super_admin', 'admin'),
    async (req: AuthenticatedRequest, res) => {
      const paymentId = String(req.params.paymentId);
      const reason = String(req.body?.reason || 'Admin-authorized refund').trim();

      const result = await updateState((draft) => {
        const payment = draft.payments.find((p) => p.id === paymentId);
        if (!payment) return { error: 'Payment record not found.', status: 404 };
        if (payment.status !== 'captured') {
          return { error: 'Only captured payments can be refunded.', status: 400 };
        }
        const nowIso = new Date().toISOString();
        payment.status = 'refunded';
        const purchase = draft.coursePurchases.find((cp) => cp.paymentId === paymentId);
        if (purchase) purchase.status = 'refunded';

        const enr = draft.courseEnrollments.find(
          (e) => e.courseId === payment.courseId && e.userId === payment.userId
        );
        if (enr) {
          enr.status = 'revoked';
          enr.updatedAt = nowIso;
        }

        const refund = {
          id: `ref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          paymentId,
          purchaseId: purchase?.id || '',
          courseId: payment.courseId,
          userId: payment.userId,
          currency: payment.currency,
          amountMinor: payment.grossAmountMinor,
          reason,
          processedBy: req.authUser!.id,
          createdAt: nowIso,
        };
        draft.refunds.unshift(refund);
        appendAuditLog(draft, {
          userId: req.authUser!.id,
          action: 'admin_payment_refunded',
          resource: 'refunds',
          details: `Refunded ${payment.currency} ${payment.grossAmountMinor} (${paymentId})`,
        });
        return { refund };
      });
      if ('error' in result) {
        return res.status(result.status ?? 400).json({ error: result.error });
      }
      res.json(result);
    }
  );

  return router;
}
