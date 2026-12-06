import React, { useCallback, useRef } from 'react';
import { SurfaceTone } from './particleEngine';
import { useParticles } from './ParticleSystem';

const TONE_GLOW_VARS: Record<SurfaceTone, { glow: string; border: string }> = {
  gold: {
    glow: 'rgba(245, 196, 81, 0.11)',
    border: 'rgba(245, 196, 81, 0.36)',
  },
  blue: {
    glow: 'rgba(96, 165, 250, 0.11)',
    border: 'rgba(96, 165, 250, 0.36)',
  },
  profit: {
    glow: 'rgba(16, 185, 129, 0.12)',
    border: 'rgba(16, 185, 129, 0.38)',
  },
  loss: {
    glow: 'rgba(239, 68, 68, 0.10)',
    border: 'rgba(239, 68, 68, 0.32)',
  },
};

export interface InteractiveSurfaceProps
  extends React.HTMLAttributes<HTMLDivElement> {
  tone?: SurfaceTone;
  lift?: boolean;
  emitParticles?: boolean;
  burstOnClick?: boolean;
}

/**
 * High-performance interactive card/surface wrapper.
 * Updates radial glow coordinates directly via DOM CSS custom properties
 * (--mx, --my) so mouse movement triggers ZERO React re-renders.
 */
export const InteractiveSurface = React.forwardRef<
  HTMLDivElement,
  InteractiveSurfaceProps
>(function InteractiveSurface(
  {
    tone = 'gold',
    lift = true,
    emitParticles = true,
    burstOnClick = false,
    className = '',
    style,
    onMouseEnter,
    onMouseMove,
    onMouseLeave,
    onClick,
    children,
    ...rest
  },
  forwardedRef
) {
  const localRef = useRef<HTMLDivElement | null>(null);
  const lastStreamRef = useRef<number>(0);
  const { emitHoverEnter, emitHoverStream, emitHoverLeave, emitButtonBurst } =
    useParticles();

  const setRefs = useCallback(
    (node: HTMLDivElement | null) => {
      localRef.current = node;
      if (typeof forwardedRef === 'function') {
        forwardedRef(node);
      } else if (forwardedRef) {
        forwardedRef.current = node;
      }
    },
    [forwardedRef]
  );

  const handleMouseEnter = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = localRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${e.clientX - rect.left}px`);
      el.style.setProperty('--my', `${e.clientY - rect.top}px`);
      if (emitParticles) {
        emitHoverEnter(rect, tone);
      }
    }
    onMouseEnter?.(e);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = localRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${e.clientX - rect.left}px`);
      el.style.setProperty('--my', `${e.clientY - rect.top}px`);

      if (emitParticles) {
        const now = performance.now();
        if (now - lastStreamRef.current > 150) {
          lastStreamRef.current = now;
          emitHoverStream(e.clientX, e.clientY, tone);
        }
      }
    }
    onMouseMove?.(e);
  };

  const handleMouseLeave = (e: React.MouseEvent<HTMLDivElement>) => {
    if (emitParticles) {
      emitHoverLeave(e.clientX, e.clientY, tone);
    }
    onMouseLeave?.(e);
  };

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (burstOnClick && localRef.current) {
      emitButtonBurst(localRef.current.getBoundingClientRect(), tone);
    }
    onClick?.(e);
  };

  const toneVars = TONE_GLOW_VARS[tone];

  return (
    <div
      ref={setRefs}
      onMouseEnter={handleMouseEnter}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      onClick={handleClick}
      style={
        {
          '--glow-color': toneVars.glow,
          '--border-glow': toneVars.border,
          ...style,
        } as React.CSSProperties
      }
      className={`interactive-surface ${
        lift ? 'interactive-surface-lift' : ''
      } ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
});

export interface InteractiveButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: SurfaceTone;
  burstOnClick?: boolean;
}

export const InteractiveButton = React.forwardRef<
  HTMLButtonElement,
  InteractiveButtonProps
>(function InteractiveButton(
  {
    tone = 'gold',
    burstOnClick = true,
    className = '',
    style,
    onMouseEnter,
    onMouseMove,
    onClick,
    children,
    ...rest
  },
  forwardedRef
) {
  const localRef = useRef<HTMLButtonElement | null>(null);
  const { emitButtonBurst, emitHoverEnter } = useParticles();

  const setRefs = useCallback(
    (node: HTMLButtonElement | null) => {
      localRef.current = node;
      if (typeof forwardedRef === 'function') {
        forwardedRef(node);
      } else if (forwardedRef) {
        forwardedRef.current = node;
      }
    },
    [forwardedRef]
  );

  const handleMouseEnter = (e: React.MouseEvent<HTMLButtonElement>) => {
    const el = localRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${e.clientX - rect.left}px`);
      el.style.setProperty('--my', `${e.clientY - rect.top}px`);
      if (!rest.disabled) {
        emitHoverEnter(rect, tone);
      }
    }
    onMouseEnter?.(e);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLButtonElement>) => {
    const el = localRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${e.clientX - rect.left}px`);
      el.style.setProperty('--my', `${e.clientY - rect.top}px`);
    }
    onMouseMove?.(e);
  };

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (burstOnClick && localRef.current && !rest.disabled) {
      emitButtonBurst(localRef.current.getBoundingClientRect(), tone);
    }
    onClick?.(e);
  };

  const toneVars = TONE_GLOW_VARS[tone];

  return (
    <button
      ref={setRefs}
      onMouseEnter={handleMouseEnter}
      onMouseMove={handleMouseMove}
      onClick={handleClick}
      style={
        {
          '--glow-color': toneVars.glow,
          '--border-glow': toneVars.border,
          ...style,
        } as React.CSSProperties
      }
      className={`interactive-surface ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
});
