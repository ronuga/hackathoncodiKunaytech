import { Injectable } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class ConfettiService {
  private readonly colors = ['#5ef2b6', '#0b0d0c', '#ffffff', '#1f7a55', '#ffd166', '#ff8fa3'];
  private readonly durationMs = 2200;
  private readonly fadeMs = 500;

  private stopCurrent: (() => void) | null = null;

  launch(): void {
    this.stopCurrent?.();

    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    if (typeof requestAnimationFrame !== 'function' || !document.body) return;

    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    Object.assign(canvas.style, {
      position: 'fixed',
      inset: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
      zIndex: '9999',
    });
    const context = canvas.getContext('2d');
    if (!context) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let width = window.innerWidth;
    let height = window.innerHeight;
    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const originX = width / 2;
    const originY = height * 0.42;
    const count = Math.round(Math.min(160, Math.max(70, width / 9)));
    const particles = Array.from({ length: count }, () => {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.1;
      const speed = 7 + Math.random() * 10;
      return {
        x: originX + (Math.random() - 0.5) * 60,
        y: originY + (Math.random() - 0.5) * 30,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        angle: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 0.4,
        width: 5 + Math.random() * 6,
        height: 8 + Math.random() * 8,
        color: this.colors[Math.floor(Math.random() * this.colors.length)],
        round: Math.random() < 0.25,
        wobble: 0.6 + Math.random() * 1.6,
        phase: Math.random() * Math.PI * 2,
      };
    });

    let startedAt: number | null = null;
    let frame = 0;

    const stop = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
      canvas.remove();
      if (this.stopCurrent === stop) this.stopCurrent = null;
    };
    this.stopCurrent = stop;

    const drawFrame = (now: number) => {
      if (startedAt === null) startedAt = now;
      const elapsed = now - startedAt;
      const fadeStart = this.durationMs - this.fadeMs;
      const fade = elapsed > fadeStart ? 1 - (elapsed - fadeStart) / this.fadeMs : 1;
      context.clearRect(0, 0, width, height);
      context.globalAlpha = Math.max(0, Math.min(1, fade));

      for (const particle of particles) {
        particle.vy += 0.32;
        particle.vx *= 0.992;
        particle.vy *= 0.992;
        particle.x += particle.vx + Math.sin(particle.phase) * particle.wobble;
        particle.y += particle.vy;
        particle.angle += particle.spin;
        particle.phase += 0.08;

        context.save();
        context.translate(particle.x, particle.y);
        context.rotate(particle.angle);
        context.fillStyle = particle.color;
        if (particle.round) {
          context.beginPath();
          context.arc(0, 0, particle.width / 2, 0, Math.PI * 2);
          context.fill();
        } else {
          context.fillRect(
            -particle.width / 2,
            -particle.height / 2,
            particle.width,
            particle.height,
          );
        }
        context.restore();
      }

      context.globalAlpha = 1;
      if (elapsed < this.durationMs) {
        frame = requestAnimationFrame(drawFrame);
      } else {
        stop();
      }
    };

    document.body.append(canvas);
    window.addEventListener('resize', resize);
    frame = requestAnimationFrame(drawFrame);
  }
}
