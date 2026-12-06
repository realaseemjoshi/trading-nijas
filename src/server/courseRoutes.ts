import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { Router } from 'express';
import {
  resolveSafeMediaPath,
  signMediaPlaybackUrl,
  verifyMediaPlaybackSignature,
} from './courseMediaService.ts';
import {
  AuthenticatedRequest,
  requireAuth,
  validateEmail,
} from './security.ts';
import { appendAuditLog, readState, updateState } from './store.ts';

function getWebhookSecret(): string | null {
  const s = process.env.PAYMENT_WEBHOOK_SECRET?.trim();
  return s && s.length >= 16 ? s : null;
}

export function createCourseRouter(): Router {
  const router = Router();

  // Publicly accessible list of PUBLISHED courses ONLY (never drafts, zero fake data)
  router.get('/courses', requireAuth, async (req: AuthenticatedRequest, res) => {
    const state = await readState();
    const userId = req.authUser!.id;
    const published = state.videoCourses.filter((c) => c.status === 'published');

    const courses = published.map((c) => {
      const modules = state.courseModules
        .filter((m) => m.courseId === c.id)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      const lessons = state.courseLessons
        .filter((l) => l.courseId === c.id)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      const enrollment = state.courseEnrollments.find(
        (e) => e.courseId === c.id && e.userId === userId && e.status === 'active'
      );
      const thumbnailUrl = c.thumbnailAssetId
        ? signMediaPlaybackUrl({ assetId: c.thumbnailAssetId, userId, ttlSeconds: 900 }).url
        : undefined;

      return {
        ...c,
        thumbnailUrl,
        moduleCount: modules.length,
        lessonCount: lessons.length,
        totalDurationMinutes: lessons.reduce((acc, l) => acc + l.durationMinutes, 0),
        enrolled: Boolean(enrollment),
        completedLessonIds: enrollment?.completedLessonIds ?? [],
      };
    });

    const userWaitlist = state.courseWaitlist.some(
      (w) => w.userId === userId || w.email === req.authUser!.email
    );

    res.json({
      courses,
      waitlistJoined: userWaitlist,
    });
  });

  // Course detail (published, or previewable by admin/course_manager)
  router.get('/courses/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    const courseId = String(req.params.id);
    const userId = req.authUser!.id;
    const isStaff = ['super_admin', 'admin', 'course_manager'].includes(req.authUser!.role);
    const state = await readState();

    const course = state.videoCourses.find((c) => c.id === courseId);
    if (!course || (course.status !== 'published' && !isStaff)) {
      return res.status(404).json({ error: 'Course not found.' });
    }

    const enrollment = state.courseEnrollments.find(
      (e) => e.courseId === course.id && e.userId === userId && e.status === 'active'
    );
    const modules = state.courseModules
      .filter((m) => m.courseId === course.id)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const lessons = state.courseLessons
      .filter((l) => l.courseId === course.id)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((l) => ({
        id: l.id,
        courseId: l.courseId,
        moduleId: l.moduleId,
        title: l.title,
        description: l.description,
        durationMinutes: l.durationMinutes,
        sortOrder: l.sortOrder,
        isFreePreview: l.isFreePreview,
        hasVideo: Boolean(l.videoAssetId),
      }));

    const thumbnailUrl = course.thumbnailAssetId
      ? signMediaPlaybackUrl({ assetId: course.thumbnailAssetId, userId, ttlSeconds: 900 }).url
      : undefined;

    res.json({
      course: { ...course, thumbnailUrl },
      modules,
      lessons,
      enrolled: Boolean(enrollment),
      completedLessonIds: enrollment?.completedLessonIds ?? [],
    });
  });

  // Consented Waitlist / Notification Signup when Courses catalog is empty
  router.post('/courses/waitlist', requireAuth, async (req: AuthenticatedRequest, res) => {
    const email = String(req.body?.email || req.authUser!.email).trim().toLowerCase();
    const consent = req.body?.consent === true;

    if (!validateEmail(email)) {
      return res.status(400).json({ error: 'Valid email address is required.' });
    }
    if (!consent) {
      return res.status(400).json({
        error: 'Explicit notification consent is required before saving your email.',
      });
    }

    const entry = await updateState((draft) => {
      const existing = draft.courseWaitlist.find((w) => w.email === email);
      if (existing) return existing;
      const created = {
        id: `cwl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        userId: req.authUser!.id,
        email,
        consent: true,
        createdAt: new Date().toISOString(),
      };
      draft.courseWaitlist.unshift(created);
      appendAuditLog(draft, {
        userId: req.authUser!.id,
        action: 'course_waitlist_joined',
        resource: 'courseWaitlist',
        details: `Opted in for course release notifications (${email})`,
      });
      return created;
    });

    res.status(201).json({ entry });
  });

  // Time-limited signed playback URL generation (enforces enrollment, free preview, or admin access)
  router.get(
    '/courses/:courseId/lessons/:lessonId/playback',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const courseId = String(req.params.courseId);
      const lessonId = String(req.params.lessonId);
      const userId = req.authUser!.id;
      const isStaff = ['super_admin', 'admin', 'course_manager'].includes(req.authUser!.role);

      const state = await readState();
      const course = state.videoCourses.find((c) => c.id === courseId);
      if (!course || (course.status !== 'published' && !isStaff)) {
        return res.status(404).json({ error: 'Course not found.' });
      }
      const lesson = state.courseLessons.find(
        (l) => l.id === lessonId && l.courseId === courseId
      );
      if (!lesson) {
        return res.status(404).json({ error: 'Lesson not found.' });
      }
      if (!lesson.videoAssetId) {
        return res.status(404).json({ error: 'No video uploaded for this lesson yet.' });
      }

      const enrolled = state.courseEnrollments.some(
        (e) => e.courseId === courseId && e.userId === userId && e.status === 'active'
      );
      if (!enrolled && !lesson.isFreePreview && !isStaff) {
        return res.status(403).json({
          error: 'Enrollment required to stream this course lesson.',
        });
      }

      const signed = signMediaPlaybackUrl({
        assetId: lesson.videoAssetId,
        userId,
        ttlSeconds: 300,
      });
      res.json(signed);
    }
  );

  // Mark course lesson completed for enrolled user
  router.post(
    '/courses/:courseId/lessons/:lessonId/complete',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const courseId = String(req.params.courseId);
      const lessonId = String(req.params.lessonId);
      const userId = req.authUser!.id;

      const updated = await updateState((draft) => {
        const enrollment = draft.courseEnrollments.find(
          (e) => e.courseId === courseId && e.userId === userId && e.status === 'active'
        );
        if (!enrollment) return null;
        if (!enrollment.completedLessonIds.includes(lessonId)) {
          enrollment.completedLessonIds.push(lessonId);
          enrollment.updatedAt = new Date().toISOString();
        }
        return enrollment;
      });

      if (!updated) {
        return res.status(403).json({ error: 'Active enrollment required.' });
      }
      res.json({ enrollment: updated });
    }
  );

  // Protected Signed Media Streaming Endpoint (never exposes direct disk paths or unauthenticated access)
  router.get('/courses/media/:assetId', requireAuth, async (req: AuthenticatedRequest, res) => {
    const assetId = String(req.params.assetId);
    const uid = String(req.query.uid || '');
    const exp = Number(req.query.exp || 0);
    const sig = String(req.query.sig || '');

    if (
      uid !== req.authUser!.id ||
      !verifyMediaPlaybackSignature({ assetId, userId: uid, exp, sig })
    ) {
      return res.status(403).json({ error: 'Invalid or expired signed media URL.' });
    }

    const state = await readState();
    const asset = state.courseVideoAssets.find((a) => a.id === assetId);
    if (!asset) {
      return res.status(404).json({ error: 'Media asset not found.' });
    }

    const course = state.videoCourses.find((c) => c.id === asset.courseId);
    const isStaff = ['super_admin', 'admin', 'course_manager'].includes(req.authUser!.role);
    if (!course || (course.status !== 'published' && !isStaff)) {
      return res.status(404).json({ error: 'Course media unavailable.' });
    }

    if (asset.kind === 'video' && !isStaff) {
      const enrolled = state.courseEnrollments.some(
        (e) => e.courseId === course.id && e.userId === uid && e.status === 'active'
      );
      const freePreviewLesson = state.courseLessons.some(
        (l) => l.videoAssetId === asset.id && l.isFreePreview
      );
      if (!enrolled && !freePreviewLesson) {
        return res.status(403).json({ error: 'Enrollment required for video playback.' });
      }
    }

    const safePath = resolveSafeMediaPath(asset.storageKey);
    if (!safePath) {
      return res.status(400).json({ error: 'Invalid storage reference.' });
    }

    try {
      const buf = await fs.readFile(safePath);
      res.setHeader('Content-Type', asset.mimeType);
      res.setHeader('Content-Length', String(buf.byteLength));
      res.setHeader('Cache-Control', 'private, max-age=60');
      res.send(buf);
    } catch {
      res.status(404).json({ error: 'Media file missing on disk.' });
    }
  });

  // Payment Checkout Initiation (Creates Pending Payment Order — NEVER marks paid without server webhook or free-course enrollment)
  router.post('/courses/:id/checkout', requireAuth, async (req: AuthenticatedRequest, res) => {
    const courseId = String(req.params.id);
    const userId = req.authUser!.id;
    const gateway = req.body?.gateway === 'stripe' ? 'stripe' : 'razorpay';

    const result = await updateState((draft) => {
      const course = draft.videoCourses.find(
        (c) => c.id === courseId && c.status === 'published'
      );
      if (!course) return { error: 'Published course not found.', status: 404 };

      const alreadyEnrolled = draft.courseEnrollments.some(
        (e) => e.courseId === courseId && e.userId === userId && e.status === 'active'
      );
      if (alreadyEnrolled) {
        return { error: 'You are already enrolled in this course.', status: 409 };
      }

      const finalMinor = course.discountPriceMinor ?? course.priceMinor;
      const nowIso = new Date().toISOString();

      if (finalMinor === 0) {
        const enrollment = {
          id: `enr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          courseId,
          userId,
          source: 'free' as const,
          completedLessonIds: [],
          status: 'active' as const,
          enrolledAt: nowIso,
          updatedAt: nowIso,
        };
        draft.courseEnrollments.unshift(enrollment);
        return { enrolledFree: true, enrollment };
      }

      const feeMinor = Math.round(finalMinor * 0.02);
      const orderId = `payord_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const payment = {
        id: `pay-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        orderId,
        gateway: gateway as 'razorpay' | 'stripe',
        courseId,
        userId,
        currency: course.currency,
        grossAmountMinor: finalMinor,
        feeMinor,
        netAmountMinor: Math.max(0, finalMinor - feeMinor),
        status: 'pending' as const,
        createdAt: nowIso,
      };
      draft.payments.unshift(payment);

      appendAuditLog(draft, {
        userId,
        action: 'course_checkout_initiated',
        resource: 'payments',
        details: `Pending ${course.currency} order ${orderId} for course ${course.title}`,
      });

      return {
        enrolledFree: false,
        payment,
        gatewayConfigured: Boolean(
          process.env.RAZORPAY_KEY_ID || process.env.STRIPE_SECRET_KEY
        ),
      };
    });

    if ('error' in result) {
      return res.status(result.status ?? 400).json({ error: result.error });
    }
    res.status(201).json(result);
  });

  // Server-Verified Payment Webhook (Idempotent, HMAC-SHA256 verified, NEVER trusts client redirect)
  router.post('/payments/webhook', async (req, res) => {
    const secret = getWebhookSecret();
    if (!secret) {
      return res.status(503).json({
        error: 'PAYMENT_WEBHOOK_SECRET is not configured on the server.',
      });
    }

    const signature = String(req.headers['x-webhook-signature'] || '').trim();
    const rawPayload = JSON.stringify(req.body || {});
    const expected = crypto
      .createHmac('sha256', secret)
      .update(rawPayload)
      .digest('hex');

    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    if (!signature || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(401).json({ error: 'Invalid payment webhook signature.' });
    }

    const webhookEventId = String(req.body?.eventId || '').trim();
    const orderId = String(req.body?.orderId || '').trim();
    const gatewayPaymentId = String(req.body?.gatewayPaymentId || '').trim();
    const eventType = String(req.body?.event || '').trim();

    if (!webhookEventId || !orderId || !eventType) {
      return res.status(400).json({ error: 'Missing required webhook event fields.' });
    }

    const outcome = await updateState((draft) => {
      // Idempotency guard: ignore duplicate webhook delivery
      const duplicate = draft.payments.find((p) => p.webhookEventId === webhookEventId);
      if (duplicate) {
        return { duplicate: true, payment: duplicate };
      }

      const payment = draft.payments.find((p) => p.orderId === orderId);
      if (!payment) {
        return { error: 'Payment order not found.', status: 404 };
      }

      const nowIso = new Date().toISOString();
      if (eventType === 'payment.captured') {
        payment.status = 'captured';
        payment.gatewayPaymentId = gatewayPaymentId || `gw_${Date.now()}`;
        payment.webhookEventId = webhookEventId;
        payment.capturedAt = nowIso;

        const existingPurchase = draft.coursePurchases.find(
          (cp) => cp.paymentId === payment.id
        );
        if (!existingPurchase) {
          draft.coursePurchases.unshift({
            id: `pur-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            courseId: payment.courseId,
            userId: payment.userId,
            paymentId: payment.id,
            currency: payment.currency,
            amountMinor: payment.grossAmountMinor,
            status: 'completed',
            purchasedAt: nowIso,
          });
        }

        const existingEnroll = draft.courseEnrollments.find(
          (e) => e.courseId === payment.courseId && e.userId === payment.userId
        );
        if (existingEnroll) {
          existingEnroll.status = 'active';
          existingEnroll.updatedAt = nowIso;
        } else {
          draft.courseEnrollments.unshift({
            id: `enr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            courseId: payment.courseId,
            userId: payment.userId,
            source: 'payment',
            completedLessonIds: [],
            status: 'active',
            enrolledAt: nowIso,
            updatedAt: nowIso,
          });
        }

        appendAuditLog(draft, {
          userId: payment.userId,
          action: 'payment_captured_webhook',
          resource: 'payments',
          details: `Verified payment ${payment.id} (${payment.currency} ${payment.grossAmountMinor})`,
        });
      } else if (eventType === 'payment.failed') {
        payment.status = 'failed';
        payment.webhookEventId = webhookEventId;
      }

      return { duplicate: false, payment };
    });

    if ('error' in outcome) {
      return res.status(outcome.status ?? 400).json({ error: outcome.error });
    }
    res.json({ ok: true, ...outcome });
  });

  return router;
}
