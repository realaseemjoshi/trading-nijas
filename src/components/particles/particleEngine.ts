export interface ParticleColors {
  gold: string;
  blue: string;
  profit: string;
  loss: string;
}

export type ParticleDensityPreset = 'low' | 'medium' | 'high';

export interface ParticleConfig {
  colors: ParticleColors;
  density: ParticleDensityPreset | number;
  speed: number;
  interactionIntensity: number;
  ambientEnabled: boolean;
  cursorEffectEnabled: boolean;
  connectionDistance: number;
}

export type SurfaceTone = 'gold' | 'blue' | 'profit' | 'loss';

export const DEFAULT_PARTICLE_CONFIG: ParticleConfig = {
  colors: {
    gold: '#F5C451',
    blue: '#60A5FA',
    profit: '#10B981',
    loss: '#EF4444',
  },
  density: 'medium',
  speed: 1,
  interactionIntensity: 1,
  ambientEnabled: true,
  cursorEffectEnabled: true,
  connectionDistance: 94,
};

interface AmbientParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  depth: number;
  alpha: number;
  baseAlpha: number;
  color: string;
  phase: number;
}

interface ForegroundParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  maxAlpha: number;
  life: number;
  maxLife: number;
  color: string;
  glow: boolean;
  connectable: boolean;
  drag: number;
  gravity: number;
  sway: number;
  phase: number;
}

interface CursorSatellite {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  orbitRadius: number;
  orbitSpeed: number;
  size: number;
  color: string;
  alpha: number;
}

function hexToRgb(hex: string): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) {
    return '245, 196, 81';
  }
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `${r}, ${g}, ${b}`;
}

export class ParticleEngine {
  private ambientCanvas: HTMLCanvasElement | null = null;
  private foregroundCanvas: HTMLCanvasElement | null = null;
  private ambientCtx: CanvasRenderingContext2D | null = null;
  private foregroundCtx: CanvasRenderingContext2D | null = null;

  private config: ParticleConfig = { ...DEFAULT_PARTICLE_CONFIG };
  private ambientParticles: AmbientParticle[] = [];
  private fgParticles: ForegroundParticle[] = [];
  private satellites: CursorSatellite[] = [];

  private width = 0;
  private height = 0;
  private dpr = 1;

  private pointerX = -9999;
  private pointerY = -9999;
  private prevPointerX = -9999;
  private prevPointerY = -9999;
  private pointerActive = false;
  private parallaxX = 0;
  private parallaxY = 0;
  private lastTrailTime = 0;

  private rafId: number | null = null;
  private lastFrameTime = 0;
  private isTabHidden = false;
  private reducedMotion = false;
  private isMobile = false;
  private isLowPower = false;

  private rgbCache = new Map<string, string>();

  constructor(initialConfig?: Partial<ParticleConfig>) {
    if (initialConfig) {
      this.updateConfig(initialConfig);
    }
    this.detectEnvironment();
  }

  private getRgb(hex: string): string {
    const cached = this.rgbCache.get(hex);
    if (cached) return cached;
    const rgb = hexToRgb(hex);
    this.rgbCache.set(hex, rgb);
    return rgb;
  }

  public detectEnvironment(): void {
    if (typeof window === 'undefined') return;
    this.isMobile = window.innerWidth < 768;
    const hw = navigator.hardwareConcurrency ?? 8;
    const mem = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
    this.isLowPower = hw <= 4 || mem <= 4;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.isTabHidden = document.hidden;
  }

  public getCapabilities() {
    return {
      isMobile: this.isMobile,
      isLowPower: this.isLowPower,
      reducedMotion: this.reducedMotion,
    };
  }

  public attachCanvases(
    ambient: HTMLCanvasElement | null,
    foreground: HTMLCanvasElement | null
  ): void {
    this.ambientCanvas = ambient;
    this.foregroundCanvas = foreground;
    this.ambientCtx = ambient ? ambient.getContext('2d', { alpha: true }) : null;
    this.foregroundCtx = foreground ? foreground.getContext('2d', { alpha: true }) : null;
    this.resize();
    this.seedAmbient();
    this.seedSatellites();
    this.start();
  }

  public detach(): void {
    this.stop();
    this.ambientCanvas = null;
    this.foregroundCanvas = null;
    this.ambientCtx = null;
    this.foregroundCtx = null;
  }

  public updateConfig(next: Partial<ParticleConfig>): void {
    const prevAmbient = this.config.ambientEnabled;
    const prevDensity = this.config.density;
    this.config = {
      ...this.config,
      ...next,
      colors: {
        ...this.config.colors,
        ...(next.colors ?? {}),
      },
    };
    this.rgbCache.clear();
    if (
      this.ambientCanvas &&
      (prevAmbient !== this.config.ambientEnabled || prevDensity !== this.config.density)
    ) {
      this.seedAmbient();
      this.seedSatellites();
    }
  }

  public setReducedMotion(value: boolean): void {
    this.reducedMotion = value;
    if (value) {
      this.fgParticles = [];
      this.clearCanvases();
    } else {
      this.seedAmbient();
      this.seedSatellites();
    }
  }

  public setTabHidden(hidden: boolean): void {
    this.isTabHidden = hidden;
    if (hidden) {
      this.stop();
    } else {
      this.lastFrameTime = performance.now();
      this.start();
    }
  }

  public resize(): void {
    if (typeof window === 'undefined') return;
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.isMobile = this.width < 768;
    this.dpr = Math.min(window.devicePixelRatio || 1, this.isLowPower ? 1.25 : 2);

    for (const canvas of [this.ambientCanvas, this.foregroundCanvas]) {
      if (!canvas) continue;
      canvas.width = Math.floor(this.width * this.dpr);
      canvas.height = Math.floor(this.height * this.dpr);
      canvas.style.width = `${this.width}px`;
      canvas.style.height = `${this.height}px`;
    }

    if (this.ambientCtx) {
      this.ambientCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }
    if (this.foregroundCtx) {
      this.foregroundCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }
  }

  private getDensityFactor(): number {
    let base = 1;
    if (typeof this.config.density === 'number') {
      base = Math.max(0.2, Math.min(1.6, this.config.density));
    } else if (this.config.density === 'low') {
      base = 0.55;
    } else if (this.config.density === 'high') {
      base = 1.3;
    }
    if (this.isMobile) base *= 0.45;
    if (this.isLowPower) base *= 0.6;
    return base;
  }

  private getMaxForegroundParticles(): number {
    const base = this.isMobile ? 50 : this.isLowPower ? 75 : 135;
    return Math.round(base * Math.min(1.3, this.getDensityFactor() + 0.15));
  }

  private seedAmbient(): void {
    if (!this.config.ambientEnabled || this.reducedMotion || this.width === 0) {
      this.ambientParticles = [];
      return;
    }
    const count = Math.max(8, Math.round(30 * this.getDensityFactor()));
    const { gold, blue } = this.config.colors;

    this.ambientParticles = Array.from({ length: count }, (_, i) => {
      const depth = 0.35 + Math.random() * 0.65;
      const isGold = i % 3 === 0;
      const baseAlpha = (0.14 + depth * 0.22) * (isGold ? 0.9 : 1);
      return {
        x: Math.random() * this.width,
        y: Math.random() * this.height,
        vx: (Math.random() - 0.5) * 0.22 * depth,
        vy: (Math.random() - 0.5) * 0.18 * depth - 0.03,
        size: 0.9 + depth * 1.4,
        depth,
        alpha: baseAlpha,
        baseAlpha,
        color: isGold ? gold : blue,
        phase: Math.random() * Math.PI * 2,
      };
    });
  }

  private seedSatellites(): void {
    if (this.reducedMotion || this.isMobile) {
      this.satellites = [];
      return;
    }
    const count = this.isLowPower ? 5 : 8;
    const { gold, blue } = this.config.colors;
    this.satellites = Array.from({ length: count }, (_, i) => ({
      x: this.width * 0.5,
      y: this.height * 0.5,
      vx: 0,
      vy: 0,
      angle: (i / count) * Math.PI * 2,
      orbitRadius: 16 + (i % 3) * 11,
      orbitSpeed: (0.012 + (i % 4) * 0.004) * (i % 2 === 0 ? 1 : -1),
      size: 1.15 + (i % 3) * 0.4,
      color: i % 3 === 0 ? gold : blue,
      alpha: 0,
    }));
  }

  public handlePointerMove(x: number, y: number): void {
    this.prevPointerX = this.pointerActive ? this.pointerX : x;
    this.prevPointerY = this.pointerActive ? this.pointerY : y;
    this.pointerX = x;
    this.pointerY = y;
    this.pointerActive = true;

    if (this.reducedMotion || !this.config.cursorEffectEnabled || this.isMobile) {
      return;
    }

    const now = performance.now();
    const dx = x - this.prevPointerX;
    const dy = y - this.prevPointerY;
    const dist = Math.hypot(dx, dy);

    // Subtle trail on movement, rate-limited to avoid excessive density
    if (dist > 3 && now - this.lastTrailTime > 26) {
      this.lastTrailTime = now;
      const intensity = this.config.interactionIntensity;
      const count = dist > 28 && !this.isLowPower ? 2 : 1;
      for (let i = 0; i < count; i++) {
        const useGold = Math.random() < 0.38;
        const color = useGold ? this.config.colors.gold : this.config.colors.blue;
        this.spawnParticle({
          x: x + (Math.random() - 0.5) * 8,
          y: y + (Math.random() - 0.5) * 8,
          vx: dx * 0.045 + (Math.random() - 0.5) * 0.55,
          vy: dy * 0.045 + (Math.random() - 0.5) * 0.55,
          size: 1.2 + Math.random() * 1.1,
          maxAlpha: Math.min(0.7, 0.42 * intensity),
          maxLife: 420 + Math.random() * 260,
          color,
          glow: !this.isLowPower && useGold,
          connectable: true,
          drag: 0.96,
          gravity: -0.005,
        });
      }
    }
  }

  public handlePointerLeave(): void {
    this.pointerActive = false;
  }

  private spawnParticle(
    opts: Partial<ForegroundParticle> & { x: number; y: number; color: string }
  ): void {
    if (this.reducedMotion) return;
    const cap = this.getMaxForegroundParticles();
    if (this.fgParticles.length >= cap) {
      // Drop oldest particle cleanly to cap memory and draw calls
      this.fgParticles.shift();
    }

    const maxAlpha = opts.maxAlpha ?? 0.65;
    this.fgParticles.push({
      x: opts.x,
      y: opts.y,
      vx: opts.vx ?? 0,
      vy: opts.vy ?? 0,
      size: opts.size ?? 1.6,
      alpha: maxAlpha,
      maxAlpha,
      life: 0,
      maxLife: opts.maxLife ?? 650,
      color: opts.color,
      glow: opts.glow ?? false,
      connectable: opts.connectable ?? false,
      drag: opts.drag ?? 0.96,
      gravity: opts.gravity ?? 0,
      sway: opts.sway ?? 0,
      phase: Math.random() * Math.PI * 2,
    });
  }

  // --- Section B: Interactive Hover & Element Micro-Interactions ---

  public emitHoverEnter(rect: DOMRect, tone: SurfaceTone = 'gold'): void {
    if (this.reducedMotion || this.isLowPower) return;
    const intensity = this.config.interactionIntensity;
    const count = Math.max(2, Math.round((this.isMobile ? 3 : 5) * intensity));
    const color =
      tone === 'blue'
        ? this.config.colors.blue
        : tone === 'profit'
          ? this.config.colors.profit
          : tone === 'loss'
            ? this.config.colors.loss
            : this.config.colors.gold;

    for (let i = 0; i < count; i++) {
      // Emerge along the perimeter of the element
      const edge = i % 4;
      let px = rect.left + Math.random() * rect.width;
      let py = rect.top + Math.random() * rect.height;
      let vx = (Math.random() - 0.5) * 0.4;
      let vy = -0.25 - Math.random() * 0.35;

      if (edge === 0) {
        py = rect.top;
      } else if (edge === 1) {
        px = rect.right;
        vx = 0.25 + Math.random() * 0.3;
      } else if (edge === 2) {
        py = rect.bottom;
        vy = 0.15 + Math.random() * 0.25;
      } else {
        px = rect.left;
        vx = -0.25 - Math.random() * 0.3;
      }

      this.spawnParticle({
        x: px,
        y: py,
        vx,
        vy,
        size: 1.2 + Math.random() * 0.9,
        maxAlpha: 0.52 * Math.min(1.2, intensity),
        maxLife: 480 + Math.random() * 240,
        color,
        glow: true,
        connectable: false,
        drag: 0.95,
      });
    }
  }

  public emitHoverStream(x: number, y: number, tone: SurfaceTone = 'gold'): void {
    if (this.reducedMotion || this.isMobile || this.isLowPower) return;
    const color =
      tone === 'blue'
        ? this.config.colors.blue
        : tone === 'profit'
          ? this.config.colors.profit
          : this.config.colors.gold;

    this.spawnParticle({
      x: x + (Math.random() - 0.5) * 14,
      y: y + (Math.random() - 0.5) * 14,
      vx: (Math.random() - 0.5) * 0.35,
      vy: -0.25 - Math.random() * 0.3,
      size: 1.1 + Math.random() * 0.7,
      maxAlpha: 0.38 * this.config.interactionIntensity,
      maxLife: 380 + Math.random() * 180,
      color,
      glow: false,
      connectable: true,
      drag: 0.96,
    });
  }

  public emitHoverLeave(x: number, y: number, tone: SurfaceTone = 'gold'): void {
    if (this.reducedMotion || this.isMobile) return;
    const count = this.isLowPower ? 2 : 4;
    const color = tone === 'blue' ? this.config.colors.blue : this.config.colors.gold;

    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const spd = 0.5 + Math.random() * 0.9;
      this.spawnParticle({
        x,
        y,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd,
        size: 1.0 + Math.random() * 0.8,
        maxAlpha: 0.36,
        maxLife: 360 + Math.random() * 180,
        color,
        glow: false,
        drag: 0.93,
      });
    }
  }

  public emitButtonBurst(rect: DOMRect, tone: SurfaceTone = 'gold'): void {
    if (this.reducedMotion) return;
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const count = this.isMobile ? 5 : this.isLowPower ? 6 : 9;
    const color =
      tone === 'profit'
        ? this.config.colors.profit
        : tone === 'loss'
          ? this.config.colors.loss
          : tone === 'blue'
            ? this.config.colors.blue
            : this.config.colors.gold;

    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const spd = 1.0 + Math.random() * 1.4;
      this.spawnParticle({
        x: cx + (Math.random() - 0.5) * (rect.width * 0.45),
        y: cy + (Math.random() - 0.5) * (rect.height * 0.35),
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd,
        size: 1.3 + Math.random() * 0.9,
        maxAlpha: 0.65,
        maxLife: 420 + Math.random() * 200,
        color,
        glow: !this.isLowPower,
        drag: 0.92,
      });
    }
  }

  // --- Section C: Premium Trading Effects ---

  public emitProfit(rect: DOMRect): void {
    if (this.reducedMotion) return;
    const count = this.isMobile ? 7 : 14;
    for (let i = 0; i < count; i++) {
      this.spawnParticle({
        x: rect.left + 12 + Math.random() * Math.max(20, rect.width - 24),
        y: rect.bottom - 10 - Math.random() * (rect.height * 0.45),
        vx: (Math.random() - 0.5) * 0.35,
        vy: -(0.7 + Math.random() * 1.1),
        size: 1.4 + Math.random() * 1.2,
        maxAlpha: 0.72,
        maxLife: 760 + Math.random() * 360,
        color: i % 5 === 0 ? this.config.colors.gold : this.config.colors.profit,
        glow: !this.isLowPower,
        drag: 0.985,
        gravity: -0.012,
        sway: 0.025,
      });
    }
  }

  public emitLoss(rect: DOMRect): void {
    if (this.reducedMotion) return;
    const count = this.isMobile ? 6 : 11;
    for (let i = 0; i < count; i++) {
      this.spawnParticle({
        x: rect.left + 12 + Math.random() * Math.max(20, rect.width - 24),
        y: rect.top + 10 + Math.random() * (rect.height * 0.45),
        vx: (Math.random() - 0.5) * 0.25,
        vy: 0.45 + Math.random() * 0.75,
        size: 1.3 + Math.random() * 1.0,
        maxAlpha: 0.52,
        maxLife: 780 + Math.random() * 320,
        color: this.config.colors.loss,
        glow: false,
        drag: 0.98,
        gravity: 0.01,
        sway: 0.012,
      });
    }
  }

  public emitTradeSuccess(rect: DOMRect): void {
    if (this.reducedMotion) return;
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const count = this.isMobile ? 10 : 18;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.2;
      const spd = 1.2 + Math.random() * 1.8;
      this.spawnParticle({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd - 0.3,
        size: 1.5 + Math.random() * 1.1,
        maxAlpha: 0.78,
        maxLife: 580 + Math.random() * 260,
        color: i % 4 === 0 ? this.config.colors.gold : this.config.colors.profit,
        glow: !this.isLowPower,
        connectable: true,
        drag: 0.94,
      });
    }
  }

  public emitLevelUp(rect?: DOMRect): void {
    if (this.reducedMotion) return;
    const cx = rect ? rect.left + rect.width * 0.5 : this.width * 0.5;
    const cy = rect ? rect.top + rect.height * 0.5 : this.height * 0.24;
    const count = this.isMobile ? 16 : this.isLowPower ? 22 : 34;

    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const spd = 1.6 + Math.random() * 2.8;
      this.spawnParticle({
        x: cx + (Math.random() - 0.5) * 24,
        y: cy + (Math.random() - 0.5) * 12,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd - 0.9,
        size: 1.6 + Math.random() * 1.6,
        maxAlpha: 0.9,
        maxLife: 880 + Math.random() * 420,
        color: i % 5 === 0 ? this.config.colors.blue : this.config.colors.gold,
        glow: !this.isLowPower,
        connectable: i % 3 === 0,
        drag: 0.955,
        gravity: 0.02,
      });
    }
  }

  public emitAchievement(rect?: DOMRect): void {
    if (this.reducedMotion) return;
    const cx = rect ? rect.left + rect.width * 0.5 : this.width - 200;
    const cy = rect ? rect.top + rect.height * 0.5 : 88;
    const w = rect ? rect.width : 280;
    const h = rect ? rect.height : 64;
    const count = this.isMobile ? 12 : 24;

    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const px = cx + (Math.random() - 0.5) * w;
      const py = cy + (Math.random() - 0.5) * h;
      this.spawnParticle({
        x: px,
        y: py,
        vx: side * (0.4 + Math.random() * 1.1),
        vy: -(0.5 + Math.random() * 1.2),
        size: 1.4 + Math.random() * 1.4,
        maxAlpha: 0.85,
        maxLife: 760 + Math.random() * 340,
        color: this.config.colors.gold,
        glow: !this.isLowPower,
        drag: 0.96,
        gravity: -0.008,
      });
    }
  }

  // --- Animation Loop ---

  private start(): void {
    if (this.rafId !== null || this.isTabHidden) return;
    this.lastFrameTime = performance.now();
    const tick = (now: number) => {
      if (this.isTabHidden) {
        this.rafId = null;
        return;
      }
      const rawDt = now - this.lastFrameTime;
      this.lastFrameTime = now;
      // Clamp dt to 33ms so frame skips never explode physics
      const dt = Math.min(33, Math.max(8, rawDt));
      const dtFactor = (dt / 16.67) * this.config.speed;

      this.updateAndDrawAmbient(dtFactor, now);
      this.updateAndDrawForeground(dt, dtFactor);

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private clearCanvases(): void {
    if (this.ambientCtx) {
      this.ambientCtx.clearRect(0, 0, this.width, this.height);
    }
    if (this.foregroundCtx) {
      this.foregroundCtx.clearRect(0, 0, this.width, this.height);
    }
  }

  private updateAndDrawAmbient(dtFactor: number, now: number): void {
    const ctx = this.ambientCtx;
    if (!ctx) return;

    ctx.clearRect(0, 0, this.width, this.height);
    if (!this.config.ambientEnabled || this.reducedMotion || this.ambientParticles.length === 0) {
      return;
    }

    // Smooth parallax toward cursor
    const targetPx = this.pointerActive ? (this.pointerX / Math.max(1, this.width) - 0.5) * 18 : 0;
    const targetPy = this.pointerActive ? (this.pointerY / Math.max(1, this.height) - 0.5) * 14 : 0;
    this.parallaxX += (targetPx - this.parallaxX) * 0.04;
    this.parallaxY += (targetPy - this.parallaxY) * 0.04;

    const particles = this.ambientParticles;
    const connDist = 115;

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      p.x += p.vx * dtFactor;
      p.y += p.vy * dtFactor;

      if (p.x < -20) p.x = this.width + 20;
      if (p.x > this.width + 20) p.x = -20;
      if (p.y < -20) p.y = this.height + 20;
      if (p.y > this.height + 20) p.y = -20;

      p.alpha = p.baseAlpha * (0.8 + 0.2 * Math.sin(now * 0.001 + p.phase));

      const drawX = p.x - this.parallaxX * p.depth;
      const drawY = p.y - this.parallaxY * p.depth;
      const rgb = this.getRgb(p.color);

      ctx.beginPath();
      ctx.arc(drawX, drawY, p.size, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${rgb}, ${p.alpha.toFixed(3)})`;
      ctx.fill();
    }

    // Occasional faint connections between close ambient particles (skip on low-power)
    if (!this.isLowPower && !this.isMobile) {
      ctx.lineWidth = 0.55;
      for (let i = 0; i < particles.length; i++) {
        const a = particles[i];
        const ax = a.x - this.parallaxX * a.depth;
        const ay = a.y - this.parallaxY * a.depth;
        for (let j = i + 1; j < particles.length; j++) {
          const b = particles[j];
          const bx = b.x - this.parallaxX * b.depth;
          const by = b.y - this.parallaxY * b.depth;
          const dx = ax - bx;
          const dy = ay - by;
          const distSq = dx * dx + dy * dy;
          if (distSq < connDist * connDist) {
            const dist = Math.sqrt(distSq);
            const alpha = (1 - dist / connDist) * 0.075;
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.strokeStyle = `rgba(${this.getRgb(a.color)}, ${alpha.toFixed(3)})`;
            ctx.stroke();
          }
        }
      }
    }
  }

  private updateAndDrawForeground(dt: number, dtFactor: number): void {
    const ctx = this.foregroundCtx;
    if (!ctx) return;

    ctx.clearRect(0, 0, this.width, this.height);
    if (this.reducedMotion) return;

    const connectableNodes: { x: number; y: number; color: string; alpha: number }[] = [];

    // 1. Update & draw subtle cursor satellites (Section A)
    if (this.config.cursorEffectEnabled && !this.isMobile && this.satellites.length > 0) {
      const targetOpacity = this.pointerActive ? 0.52 * this.config.interactionIntensity : 0;
      for (const sat of this.satellites) {
        sat.alpha += (targetOpacity - sat.alpha) * 0.08;
        if (sat.alpha < 0.015) continue;

        sat.angle += sat.orbitSpeed * dtFactor;
        const targetX = this.pointerX + Math.cos(sat.angle) * sat.orbitRadius;
        const targetY = this.pointerY + Math.sin(sat.angle) * sat.orbitRadius;

        sat.vx = (sat.vx + (targetX - sat.x) * 0.085) * 0.72;
        sat.vy = (sat.vy + (targetY - sat.y) * 0.085) * 0.72;
        sat.x += sat.vx;
        sat.y += sat.vy;

        const rgb = this.getRgb(sat.color);
        ctx.beginPath();
        ctx.arc(sat.x, sat.y, sat.size, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb}, ${Math.min(0.75, sat.alpha).toFixed(3)})`;
        ctx.fill();

        connectableNodes.push({
          x: sat.x,
          y: sat.y,
          color: sat.color,
          alpha: sat.alpha,
        });
      }
    }

    // 2. Update & draw active trail / hover / trading particles
    for (let i = this.fgParticles.length - 1; i >= 0; i--) {
      const p = this.fgParticles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.fgParticles.splice(i, 1);
        continue;
      }

      const progress = p.life / p.maxLife;
      // Smooth ease-out fade
      p.alpha = p.maxAlpha * (1 - progress * progress);

      p.vx *= p.drag;
      p.vy = p.vy * p.drag + p.gravity * dtFactor;

      if (p.sway > 0) {
        p.vx += Math.sin(p.life * 0.008 + p.phase) * p.sway * dtFactor;
      }

      p.x += p.vx * dtFactor;
      p.y += p.vy * dtFactor;

      const rgb = this.getRgb(p.color);

      if (p.glow && !this.isLowPower) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 2.3, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb}, ${(p.alpha * 0.2).toFixed(3)})`;
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${rgb}, ${p.alpha.toFixed(3)})`;
      ctx.fill();

      if (p.connectable && !this.isLowPower) {
        connectableNodes.push({
          x: p.x,
          y: p.y,
          color: p.color,
          alpha: p.alpha,
        });
      }
    }

    // 3. Connect nearby cursor/trail particles with delicate hairline links
    const maxDist = this.config.connectionDistance;
    if (
      this.config.cursorEffectEnabled &&
      !this.isLowPower &&
      !this.isMobile &&
      connectableNodes.length > 1
    ) {
      const maxDistSq = maxDist * maxDist;
      ctx.lineWidth = 0.65;
      for (let i = 0; i < connectableNodes.length; i++) {
        const a = connectableNodes[i];
        for (let j = i + 1; j < connectableNodes.length; j++) {
          const b = connectableNodes[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < maxDistSq) {
            const dist = Math.sqrt(distSq);
            const lineAlpha = (1 - dist / maxDist) * Math.min(a.alpha, b.alpha) * 0.38;
            if (lineAlpha > 0.015) {
              ctx.beginPath();
              ctx.moveTo(a.x, a.y);
              ctx.lineTo(b.x, b.y);
              ctx.strokeStyle = `rgba(${this.getRgb(a.color)}, ${lineAlpha.toFixed(3)})`;
              ctx.stroke();
            }
          }
        }
      }
    }
  }
}
