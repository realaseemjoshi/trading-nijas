import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import {
  DEFAULT_PARTICLE_CONFIG,
  ParticleConfig,
  ParticleEngine,
  SurfaceTone,
} from './particleEngine';

interface ParticleContextValue {
  emitHoverEnter: (rect: DOMRect, tone?: SurfaceTone) => void;
  emitHoverStream: (x: number, y: number, tone?: SurfaceTone) => void;
  emitHoverLeave: (x: number, y: number, tone?: SurfaceTone) => void;
  emitButtonBurst: (rect: DOMRect, tone?: SurfaceTone) => void;
  emitProfit: (rect: DOMRect) => void;
  emitLoss: (rect: DOMRect) => void;
  emitTradeSuccess: (rect: DOMRect) => void;
  emitLevelUp: (rect?: DOMRect) => void;
  emitAchievement: (rect?: DOMRect) => void;
  config: ParticleConfig;
}

const ParticleContext = createContext<ParticleContextValue | null>(null);

export interface ParticleSystemProps extends Partial<ParticleConfig> {
  children?: React.ReactNode;
}

export const ParticleSystem: React.FC<ParticleSystemProps> = ({
  colors,
  density,
  speed,
  interactionIntensity,
  ambientEnabled,
  cursorEffectEnabled,
  connectionDistance,
  children,
}) => {
  const ambientRef = useRef<HTMLCanvasElement | null>(null);
  const foregroundRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<ParticleEngine | null>(null);

  const mergedConfig = useMemo<ParticleConfig>(
    () => ({
      colors: {
        ...DEFAULT_PARTICLE_CONFIG.colors,
        ...(colors ?? {}),
      },
      density: density ?? DEFAULT_PARTICLE_CONFIG.density,
      speed: speed ?? DEFAULT_PARTICLE_CONFIG.speed,
      interactionIntensity:
        interactionIntensity ?? DEFAULT_PARTICLE_CONFIG.interactionIntensity,
      ambientEnabled: ambientEnabled ?? DEFAULT_PARTICLE_CONFIG.ambientEnabled,
      cursorEffectEnabled:
        cursorEffectEnabled ?? DEFAULT_PARTICLE_CONFIG.cursorEffectEnabled,
      connectionDistance:
        connectionDistance ?? DEFAULT_PARTICLE_CONFIG.connectionDistance,
    }),
    [
      colors,
      density,
      speed,
      interactionIntensity,
      ambientEnabled,
      cursorEffectEnabled,
      connectionDistance,
    ]
  );

  if (!engineRef.current) {
    engineRef.current = new ParticleEngine(mergedConfig);
  }

  useEffect(() => {
    engineRef.current?.updateConfig(mergedConfig);
  }, [mergedConfig]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    engine.detectEnvironment();
    engine.attachCanvases(ambientRef.current, foregroundRef.current);

    const onPointerMove = (e: PointerEvent) => {
      engine.handlePointerMove(e.clientX, e.clientY);
    };
    const onPointerLeave = () => {
      engine.handlePointerLeave();
    };
    const onResize = () => {
      engine.resize();
    };
    const onVisibilityChange = () => {
      engine.setTabHidden(document.hidden);
    };

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotionChange = (e: MediaQueryListEvent) => {
      engine.setReducedMotion(e.matches);
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    motionQuery.addEventListener('change', onMotionChange);

    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      motionQuery.removeEventListener('change', onMotionChange);
      engine.detach();
    };
  }, []);

  const contextValue = useMemo<ParticleContextValue>(
    () => ({
      emitHoverEnter: (rect, tone) => engineRef.current?.emitHoverEnter(rect, tone),
      emitHoverStream: (x, y, tone) => engineRef.current?.emitHoverStream(x, y, tone),
      emitHoverLeave: (x, y, tone) => engineRef.current?.emitHoverLeave(x, y, tone),
      emitButtonBurst: (rect, tone) => engineRef.current?.emitButtonBurst(rect, tone),
      emitProfit: (rect) => engineRef.current?.emitProfit(rect),
      emitLoss: (rect) => engineRef.current?.emitLoss(rect),
      emitTradeSuccess: (rect) => engineRef.current?.emitTradeSuccess(rect),
      emitLevelUp: (rect) => engineRef.current?.emitLevelUp(rect),
      emitAchievement: (rect) => engineRef.current?.emitAchievement(rect),
      config: mergedConfig,
    }),
    [mergedConfig]
  );

  return (
    <ParticleContext.Provider value={contextValue}>
      {/* Ambient background particle atmosphere (z-0, strictly pointer-events-none) */}
      <canvas
        ref={ambientRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
      />

      {children}

      {/* Interactive foreground cursor constellation & burst overlay (z-40, strictly pointer-events-none) */}
      <canvas
        ref={foregroundRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-40"
      />
    </ParticleContext.Provider>
  );
};

export function useParticles(): ParticleContextValue {
  const ctx = useContext(ParticleContext);
  if (!ctx) {
    throw new Error('useParticles must be used within a <ParticleSystem>');
  }
  return ctx;
}
