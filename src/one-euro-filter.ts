/**
 * One Euro Filter (Casiez et al., 2012) para suavização adaptativa de baixa latência.
 * Mantém o cursor estável quando a mão está parada e reduz o atraso ao acelerar.
 */

function smoothingFactor(te: number, cutoff: number): number {
  const r = 2 * Math.PI * cutoff * te;
  return r / (r + 1);
}

function exponentialSmoothing(alpha: number, x: number, xPrev: number): number {
  return alpha * x + (1 - alpha) * xPrev;
}

export class OneEuroFilter1D {
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;

  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrevSec: number | null = null;

  constructor(minCutoff = 1.6, beta = 2.8, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  public reset(): void {
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrevSec = null;
  }

  public filter(x: number, timestampSec: number): number {
    if (this.xPrev === null || this.tPrevSec === null) {
      this.xPrev = x;
      this.dxPrev = 0;
      this.tPrevSec = timestampSec;
      return x;
    }

    const te = timestampSec - this.tPrevSec;
    if (te <= 1e-5) {
      return this.xPrev;
    }

    const aD = smoothingFactor(te, this.dCutoff);
    const dx = (x - this.xPrev) / te;
    const dxHat = exponentialSmoothing(aD, dx, this.dxPrev);

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = smoothingFactor(te, cutoff);
    const xHat = exponentialSmoothing(a, x, this.xPrev);

    this.xPrev = xHat;
    this.dxPrev = dxHat;
    this.tPrevSec = timestampSec;
    return xHat;
  }
}

export class OneEuroFilter2D {
  private readonly fx: OneEuroFilter1D;
  private readonly fy: OneEuroFilter1D;

  constructor(minCutoff = 1.6, beta = 2.8, dCutoff = 1.0) {
    this.fx = new OneEuroFilter1D(minCutoff, beta, dCutoff);
    this.fy = new OneEuroFilter1D(minCutoff, beta, dCutoff);
  }

  public reset(): void {
    this.fx.reset();
    this.fy.reset();
  }

  public filter(x: number, y: number, timestampMs: number): { x: number; y: number } {
    const tSec = timestampMs * 0.001;
    return {
      x: this.fx.filter(x, tSec),
      y: this.fy.filter(y, tSec),
    };
  }
}
