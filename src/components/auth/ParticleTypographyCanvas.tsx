import React, { useEffect, useRef, useState } from 'react';

interface TypoParticle {
  x: number;
  y: number;
  tx: number;
  ty: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  depth: number;
  isAccent: boolean;
}

/**
 * Engineered Canvas particle typography field:
 * Thousands of fine white particles assemble into "KEEPLINE" + a precision
 * financial market horizon line, reacting naturally to pointer/touch displacement
 * and attraction before returning smoothly to their home coordinates.
 */
export const ParticleTypographyCanvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onMq = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', onMq);
    return () => mq.removeEventListener('change', onMq);
  }, []);

  useEffect(() => {
    if (reducedMotion) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    let particles: TypoParticle[] = [];
    let rafId: number | null = null;
    let width = 0;
    let height = 0;
    let dpr = 1;

    const pointer = {
      x: -9999,
      y: -9999,
      vx: 0,
      vy: 0,
      active: false,
    };

    const hw = navigator.hardwareConcurrency ?? 8;
    const isLowPower = hw <= 4;

    const buildParticleTargets = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(300, rect.width);
      height = Math.max(240, rect.height);
      const isCompact = width < 640;
      dpr = Math.min(window.devicePixelRatio || 1, isLowPower ? 1.25 : 2);

      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Offscreen rasterization to sample crisp particle coordinates
      const offscreen = document.createElement('canvas');
      offscreen.width = Math.floor(width);
      offscreen.height = Math.floor(height);
      const octx = offscreen.getContext('2d');
      if (!octx) return;

      octx.clearRect(0, 0, offscreen.width, offscreen.height);

      // Draw "KEEPLINE" wordmark
      const fontSize = Math.min(width * 0.165, isCompact ? 56 : 112);
      octx.fillStyle = '#FFFFFF';
      octx.textAlign = 'center';
      octx.textBaseline = 'middle';
      octx.font = `700 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;

      const centerX = offscreen.width * 0.5;
      const centerY = offscreen.height * 0.44;
      octx.fillText('KEEPLINE', centerX, centerY);

      // Draw crisp geometric equity curve beneath wordmark
      const curveWidth = Math.min(offscreen.width * 0.72, fontSize * 5.2);
      const curveLeft = centerX - curveWidth * 0.5;
      const curveBaseY = centerY + fontSize * 0.72;

      octx.strokeStyle = '#D4AF37';
      octx.lineWidth = isCompact ? 2.5 : 3;
      octx.beginPath();
      const segments = 48;
      for (let i = 0; i <= segments; i++) {
        const t = i / segments;
        const px = curveLeft + t * curveWidth;
        const wave =
          Math.sin(t * Math.PI * 2.5) * (fontSize * 0.12) +
          Math.cos(t * Math.PI * 5.2) * (fontSize * 0.04) -
          t * (fontSize * 0.24);
        const py = curveBaseY + wave;
        if (i === 0) octx.moveTo(px, py);
        else octx.lineTo(px, py);
      }
      octx.stroke();

      const img = octx.getImageData(0, 0, offscreen.width, offscreen.height).data;
      // Sampling stride controls particle density cleanly per device capability
      const gap = isCompact ? 4 : isLowPower ? 4 : 3;
      const nextParticles: TypoParticle[] = [];

      for (let y = 0; y < offscreen.height; y += gap) {
        for (let x = 0; x < offscreen.width; x += gap) {
          const idx = (y * offscreen.width + x) * 4;
          const r = img[idx];
          const g = img[idx + 1];
          const b = img[idx + 2];
          const a = img[idx + 3];
          if (a > 90) {
            const isGoldCurve = r > 180 && g > 140 && b < 110;
            const depth = 0.5 + Math.random() * 0.5;
            nextParticles.push({
              x: x + (Math.random() - 0.5) * 40,
              y: y + (Math.random() - 0.5) * 40,
              tx: x,
              ty: y,
              vx: 0,
              vy: 0,
              size: isGoldCurve ? 1.15 : 0.75 + Math.random() * 0.65,
              alpha: isGoldCurve ? 0.85 : 0.45 + Math.random() * 0.5,
              depth,
              isAccent: isGoldCurve,
            });
          }
        }
      }

      // Add sparse deep-space ambient dust particles for depth
      const dustCount = isCompact ? 45 : isLowPower ? 60 : 110;
      for (let i = 0; i < dustCount; i++) {
        const rx = Math.random() * width;
        const ry = Math.random() * height;
        nextParticles.push({
          x: rx,
          y: ry,
          tx: rx,
          ty: ry,
          vx: 0,
          vy: 0,
          size: 0.65 + Math.random() * 0.6,
          alpha: 0.14 + Math.random() * 0.18,
          depth: 0.25 + Math.random() * 0.4,
          isAccent: i % 5 === 0,
        });
      }

      // Hard safety cap (~2,600 particles max)
      particles = nextParticles.slice(0, isCompact ? 950 : isLowPower ? 1400 : 2600);
    };

    const handleMove = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      const nx = clientX - rect.left;
      const ny = clientY - rect.top;
      pointer.vx = pointer.active ? nx - pointer.x : 0;
      pointer.vy = pointer.active ? ny - pointer.y : 0;
      pointer.x = nx;
      pointer.y = ny;
      pointer.active = true;
    };

    const onPointerMove = (e: PointerEvent) => handleMove(e.clientX, e.clientY);
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches[0]) {
        handleMove(e.touches[0].clientX, e.touches[0].clientY);
      }
    };
    const onPointerLeave = () => {
      pointer.active = false;
    };

    let isHidden = document.hidden;
    const onVisibility = () => {
      isHidden = document.hidden;
      if (!isHidden && rafId === null) {
        rafId = requestAnimationFrame(render);
      }
    };

    const onResize = () => {
      buildParticleTargets();
    };

    const render = () => {
      if (isHidden) {
        rafId = null;
        return;
      }

      // Subtle trailing persistence without smearing background
      ctx.clearRect(0, 0, width, height);

      const disturbRadius = width < 640 ? 64 : 96;
      const disturbSq = disturbRadius * disturbRadius;
      const attractRadius = disturbRadius * 1.65;
      const attractSq = attractRadius * attractRadius;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];

        if (pointer.active) {
          const dx = p.x - pointer.x;
          const dy = p.y - pointer.y;
          const distSq = dx * dx + dy * dy;

          if (distSq < disturbSq && distSq > 0.01) {
            const dist = Math.sqrt(distSq);
            const force = (1 - dist / disturbRadius) * 2.8 * p.depth;
            p.vx += (dx / dist) * force + pointer.vx * 0.06;
            p.vy += (dy / dist) * force + pointer.vy * 0.06;
          } else if (distSq < attractSq && distSq > disturbSq) {
            // Subtle outer gravitational pull & swirl
            const dist = Math.sqrt(distSq);
            const pull = (1 - dist / attractRadius) * 0.24;
            p.vx -= (dx / dist) * pull;
            p.vy -= (dy / dist) * pull;
          }
        }

        // Spring return force toward original typographic target
        const homeDx = p.tx - p.x;
        const homeDy = p.ty - p.y;
        p.vx += homeDx * 0.048;
        p.vy += homeDy * 0.048;

        // Smooth fluid damping
        p.vx *= 0.84;
        p.vy *= 0.84;

        p.x += p.vx;
        p.y += p.vy;

        const speed = Math.abs(p.vx) + Math.abs(p.vy);
        const dynamicAlpha = Math.min(1, p.alpha + speed * 0.04);

        if (p.isAccent) {
          ctx.fillStyle = `rgba(212, 175, 55, ${dynamicAlpha.toFixed(3)})`;
        } else {
          ctx.fillStyle = `rgba(241, 245, 249, ${dynamicAlpha.toFixed(3)})`;
        }

        // Draw crisp particle + subtle motion streak when displaced
        if (speed > 0.85) {
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * 1.4, p.y - p.vy * 1.4);
          ctx.strokeStyle = p.isAccent
            ? `rgba(212, 175, 55, ${(dynamicAlpha * 0.55).toFixed(3)})`
            : `rgba(241, 245, 249, ${(dynamicAlpha * 0.45).toFixed(3)})`;
          ctx.lineWidth = p.size;
          ctx.stroke();
        } else {
          ctx.fillRect(p.x, p.y, p.size, p.size);
        }
      }

      pointer.vx *= 0.5;
      pointer.vy *= 0.5;

      rafId = requestAnimationFrame(render);
    };

    buildParticleTargets();
    canvas.addEventListener('pointermove', onPointerMove, { passive: true });
    canvas.addEventListener('touchmove', onTouchMove, { passive: true });
    canvas.addEventListener('pointerleave', onPointerLeave, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    rafId = requestAnimationFrame(render);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [reducedMotion]);

  if (reducedMotion) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
        <div className="font-display text-5xl font-bold tracking-[0.18em] text-slate-100 sm:text-6xl">
          KEEPLINE
        </div>
        <svg
          width="280"
          height="36"
          viewBox="0 0 280 36"
          className="mt-4"
          aria-hidden="true"
        >
          <path
            d="M4 26 Q 70 8, 138 20 T 276 8"
            fill="none"
            stroke="#D4AF37"
            strokeWidth="2"
          />
        </svg>
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      aria-label="Interactive KEEPLINE particle typography"
      className="h-full w-full cursor-crosshair touch-pan-y"
    />
  );
};
