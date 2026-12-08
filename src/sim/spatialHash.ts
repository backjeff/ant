import type { AntAgent } from './types.ts';

/**
 * Uniform spatial hash grid for O(1) local neighbor queries.
 * Ensures ant-to-ant physical contact scales cleanly to thousands of agents.
 */
export class SpatialHash {
  private readonly cellSize: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly buckets: AntAgent[][];

  constructor(worldWidth: number, worldHeight: number, cellSize = 4) {
    this.cellSize = cellSize;
    this.cols = Math.ceil(worldWidth / cellSize);
    this.rows = Math.ceil(worldHeight / cellSize);
    this.buckets = Array.from({ length: this.cols * this.rows }, () => []);
  }

  clear(): void {
    for (let i = 0; i < this.buckets.length; i++) {
      this.buckets[i].length = 0;
    }
  }

  insert(ant: AntAgent): void {
    const cx = this.clampCol(Math.floor(ant.x / this.cellSize));
    const cy = this.clampRow(Math.floor(ant.y / this.cellSize));
    this.buckets[cy * this.cols + cx].push(ant);
  }

  /**
   * Finds the nearest neighboring ant within `radius` world units, excluding `self`.
   */
  findNearestNeighbor(self: AntAgent, radius: number): AntAgent | null {
    const cx = this.clampCol(Math.floor(self.x / this.cellSize));
    const cy = this.clampRow(Math.floor(self.y / this.cellSize));
    const maxDistSq = radius * radius;

    let closest: AntAgent | null = null;
    let closestDistSq = maxDistSq;

    const minX = Math.max(0, cx - 1);
    const maxX = Math.min(this.cols - 1, cx + 1);
    const minY = Math.max(0, cy - 1);
    const maxY = Math.min(this.rows - 1, cy + 1);

    for (let y = minY; y <= maxY; y++) {
      const rowOffset = y * this.cols;
      for (let x = minX; x <= maxX; x++) {
        const bucket = this.buckets[rowOffset + x];
        for (let i = 0; i < bucket.length; i++) {
          const other = bucket[i];
          if (other.id === self.id) continue;
          const dx = other.x - self.x;
          const dy = other.y - self.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < closestDistSq) {
            closestDistSq = distSq;
            closest = other;
          }
        }
      }
    }

    return closest;
  }

  /**
   * Finds the nearest ant to a clicked world coordinate (used exclusively by the UI inspector).
   */
  findNearestToPoint(px: number, py: number, radius: number): AntAgent | null {
    const cx = this.clampCol(Math.floor(px / this.cellSize));
    const cy = this.clampRow(Math.floor(py / this.cellSize));
    const span = Math.ceil(radius / this.cellSize);
    const maxDistSq = radius * radius;

    let closest: AntAgent | null = null;
    let closestDistSq = maxDistSq;

    const minX = Math.max(0, cx - span);
    const maxX = Math.min(this.cols - 1, cx + span);
    const minY = Math.max(0, cy - span);
    const maxY = Math.min(this.rows - 1, cy + span);

    for (let y = minY; y <= maxY; y++) {
      const rowOffset = y * this.cols;
      for (let x = minX; x <= maxX; x++) {
        const bucket = this.buckets[rowOffset + x];
        for (let i = 0; i < bucket.length; i++) {
          const ant = bucket[i];
          const dx = ant.x - px;
          const dy = ant.y - py;
          const distSq = dx * dx + dy * dy;
          if (distSq < closestDistSq) {
            closestDistSq = distSq;
            closest = ant;
          }
        }
      }
    }

    return closest;
  }

  private clampCol(c: number): number {
    return c < 0 ? 0 : c >= this.cols ? this.cols - 1 : c;
  }

  private clampRow(r: number): number {
    return r < 0 ? 0 : r >= this.rows ? this.rows - 1 : r;
  }
}
