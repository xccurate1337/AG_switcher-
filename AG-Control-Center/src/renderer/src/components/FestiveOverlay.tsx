import React, { useEffect, useRef } from 'react';

interface FestiveOverlayProps {
  enabled: boolean;
}

interface SnowflakeParticle {
  x: number;
  y: number;
  radius: number;
  speedY: number;
  speedX: number;
  swayAmp: number;
  swayFreq: number;
  phase: number;
  alpha: number;
  crystal: boolean;
}

function createFlake(width: number, height: number, randomY = false): SnowflakeParticle {
  const depth = Math.random(); // 0 = far, 1 = near
  const crystal = depth > 0.82;
  return {
    x: Math.random() * width,
    y: randomY ? Math.random() * height : -10 - Math.random() * 20,
    radius: crystal ? 2.4 + depth * 1.4 : 0.9 + depth * 1.5,
    speedY: 14 + depth * 24,
    speedX: (Math.random() - 0.5) * 6,
    swayAmp: 6 + depth * 10,
    swayFreq: 0.5 + Math.random() * 0.7,
    phase: Math.random() * Math.PI * 2,
    alpha: crystal ? 0.28 + depth * 0.14 : 0.14 + depth * 0.22,
    crystal,
  };
}

function drawCrystal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  for (let i = 0; i < 3; i++) {
    const angle = (i * Math.PI) / 3;
    const dx = Math.cos(angle) * r;
    const dy = Math.sin(angle) * r;
    ctx.moveTo(-dx, -dy);
    ctx.lineTo(dx, dy);
  }
  ctx.stroke();
  ctx.restore();
}

export const FestiveOverlay: React.FC<FestiveOverlayProps> = ({ enabled }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let reducedMotion = motionQuery?.matches ?? false;
    let rafId: number | null = null;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const flakeCount = 40;
    const flakes: SnowflakeParticle[] = [];

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (flakes.length === 0) {
        for (let i = 0; i < flakeCount; i++) {
          flakes.push(createFlake(width, height, true));
        }
      }
    };

    const renderFrame = (elapsedSec: number) => {
      ctx.clearRect(0, 0, width, height);
      const isLight = document.documentElement.getAttribute('data-theme') === 'light';

      for (const f of flakes) {
        const swayX = Math.sin(elapsedSec * f.swayFreq + f.phase) * f.swayAmp;
        const px = ((f.x + swayX) % width + width) % width;
        const color = isLight
          ? `rgba(88, 132, 178, ${(f.alpha * 1.25).toFixed(3)})`
          : `rgba(220, 236, 255, ${f.alpha.toFixed(3)})`;

        if (f.crystal) {
          drawCrystal(ctx, px, f.y, f.radius, color);
        } else {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(px, f.y, f.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    let lastTime = performance.now();
    let elapsedTotal = 0;

    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const tick = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      elapsedTotal += dt;

      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.y += f.speedY * dt;
        f.x += f.speedX * dt;
        if (f.y > height + 12) {
          flakes[i] = createFlake(width, height, false);
        }
      }

      renderFrame(elapsedTotal);

      if (!reducedMotion && !document.hidden) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };

    const startOrRenderStatic = () => {
      stopLoop();
      if (reducedMotion) {
        renderFrame(0);
        return;
      }
      if (!document.hidden) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    const handleMotionChange = (e: MediaQueryListEvent) => {
      reducedMotion = e.matches;
      startOrRenderStatic();
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        startOrRenderStatic();
      }
    };

    resize();
    startOrRenderStatic();

    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    motionQuery?.addEventListener?.('change', handleMotionChange);

    return () => {
      stopLoop();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      motionQuery?.removeEventListener?.('change', handleMotionChange);
    };
  }, [enabled]);

  if (!enabled) return null;

  return <canvas ref={canvasRef} className="festive-snow-canvas" aria-hidden="true" />;
};
