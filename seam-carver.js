// Browser port of the Java seam carver (github.com/Rujyng/Seam_Carving): the same
// dual-gradient energy and dynamic programming, including how ties are broken.
// Dijkstra's algorithm is included as well, to compare speed.
//
// Internally it always removes top-to-bottom seams. To shrink the height instead,
// the image is transposed on the way in and again when drawn.

export const MIN_SIZE = 3; // the energy function needs 3 pixels in each dimension

const RED = 0xff0000ff; // ABGR, as canvas pixels read on little-endian machines

export class SeamCarver {
  /**
   * @param {Uint32Array} pixels one ABGR value per pixel, row by row
   * @param {'width'|'height'} shrink the dimension to reduce
   */
  constructor(pixels, width, height, shrink = 'width') {
    this.transposed = shrink === 'height';
    this.stride = this.transposed ? height : width; // row length in the buffers; never changes
    this.cols = this.stride;                        // columns still in use; drops with each seam
    this.rows = this.transposed ? width : height;

    this.pixels = new Uint32Array(pixels.length);
    if (this.transposed) {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          this.pixels[x * height + y] = pixels[y * width + x];
        }
      }
    } else {
      this.pixels.set(pixels);
    }

    this.energy = new Float64Array(pixels.length);
    this.from = new Int8Array(pixels.length); // step (-1, 0, 1) to the best pixel in the row above
    this.maxEnergy = 0;
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        const e = this.energyAt(x, y);
        this.energy[y * this.stride + x] = e;
        if (e > this.maxEnergy) this.maxEnergy = e;
      }
    }
  }

  get width() { return this.transposed ? this.rows : this.cols; }
  get height() { return this.transposed ? this.cols : this.rows; }

  /** Dual-gradient energy: how sharply the color changes around a pixel. */
  energyAt(x, y) {
    const i = y * this.stride + x;
    return Math.sqrt(
      this.gradient(i, x, this.cols, 1) + this.gradient(i, y, this.rows, this.stride));
  }

  /** Squared color gradient along one axis; `step` is the buffer distance between neighbors. */
  gradient(i, position, size, step) {
    const p = this.pixels;
    let sum = 0;
    if (position === 0 || position === size - 1) {
      const s = position === 0 ? step : -step;
      const a = p[i], b = p[i + s], c = p[i + 2 * s];
      for (let shift = 0; shift < 24; shift += 8) {
        const d = 4 * ((b >> shift) & 255) - ((c >> shift) & 255) - 3 * ((a >> shift) & 255);
        sum += d * d;
      }
    } else {
      const a = p[i - step], b = p[i + step];
      for (let shift = 0; shift < 24; shift += 8) {
        const d = ((a >> shift) & 255) - ((b >> shift) & 255);
        sum += d * d;
      }
    }
    return sum;
  }

  /** Returns the lowest-energy seam: the column to remove in each row. */
  findSeam(algorithm = 'dp') {
    return algorithm === 'dijkstra' ? this.findSeamDijkstra() : this.findSeamDP();
  }

  findSeamDP() {
    const { cols, rows, stride, energy, from } = this;
    let above = energy.slice(0, cols); // cheapest total energy of a seam ending at each pixel
    let current = new Float64Array(cols);

    for (let y = 1; y < rows; y++) {
      const row = y * stride;
      for (let x = 0; x < cols; x++) {
        let best = above[x], step = 0;
        if (x > 0 && above[x - 1] <= best) { best = above[x - 1]; step = -1; }
        if (x < cols - 1 && above[x + 1] <= best) { best = above[x + 1]; step = 1; }
        current[x] = best + energy[row + x];
        from[row + x] = step;
      }
      [above, current] = [current, above];
    }

    let end = 0;
    for (let x = 1; x < cols; x++) if (above[x] <= above[end]) end = x;
    return this.traceSeam(end);
  }

  /**
   * The same search as a shortest-path problem: every pixel is a vertex with edges to the
   * three pixels below it, and entering a pixel costs its energy. Finds a seam with the same
   * total energy as findSeamDP, but has to keep a priority queue of pixels in order.
   */
  findSeamDijkstra() {
    const { cols, rows, stride, energy, from } = this;
    const dist = new Float64Array(rows * stride).fill(Infinity);
    const queue = new MinHeap(dist);
    for (let x = 0; x < cols; x++) {
      dist[x] = energy[x];
      queue.addOrDecrease(x);
    }

    const lastRow = (rows - 1) * stride;
    for (;;) {
      const i = queue.removeMin();
      const x = i % stride;
      if (i >= lastRow) return this.traceSeam(x);
      for (let step = -1; step <= 1; step++) {
        if (x + step < 0 || x + step >= cols) continue;
        const next = i + stride + step;
        const d = dist[i] + energy[next];
        if (d < dist[next]) {
          dist[next] = d;
          from[next] = -step;
          queue.addOrDecrease(next);
        }
      }
    }
  }

  /** Follows `from` upward, starting at column `end` of the bottom row. */
  traceSeam(end) {
    const { rows, stride, from } = this;
    const seam = new Int32Array(rows);
    for (let y = rows - 1; y >= 0; y--) {
      seam[y] = end;
      end += from[y * stride + end];
    }
    return seam;
  }

  removeSeam(seam) {
    const { rows, stride, pixels, energy } = this;
    for (let y = 0; y < rows; y++) {
      const gap = y * stride + seam[y], end = y * stride + this.cols;
      pixels.copyWithin(gap, gap + 1, end);
      energy.copyWithin(gap, gap + 1, end);
    }
    this.cols--;

    // Only pixels beside the seam (and the outer columns, which look two pixels in)
    // have new neighbors, so there is no need to recompute the whole image.
    const last = this.cols - 1;
    for (let y = 0; y < rows; y++) {
      const row = y * stride;
      const stop = Math.min(last, seam[y] + 2);
      for (let x = Math.max(0, seam[y] - 3); x <= stop; x++) energy[row + x] = this.energyAt(x, y);
      energy[row] = this.energyAt(0, y);
      energy[row + last] = this.energyAt(last, y);
    }
  }

  /**
   * Writes the current image (width x height) into `out`, right side up.
   * Optionally shows the energy map instead of the photo, and marks a seam in red.
   */
  render(out, { seam = null, showEnergy = false } = {}) {
    const { cols, rows, stride, transposed } = this;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * stride + x;
        let color = this.pixels[i];
        if (seam && seam[y] === x) {
          color = RED;
        } else if (showEnergy) {
          // Square root lifts the midtones; a linear scale is almost entirely black
          const gray = this.maxEnergy ? Math.min(255, 255 * Math.sqrt(this.energy[i] / this.maxEnergy)) : 0;
          color = 0xff000000 | (gray << 16) | (gray << 8) | gray;
        }
        out[transposed ? x * rows + y : y * cols + x] = color;
      }
    }
  }
}

/** Binary min-heap of indices into `priority`, able to move an index up when its priority drops. */
class MinHeap {
  constructor(priority) {
    this.priority = priority;
    this.items = new Int32Array(priority.length);
    this.position = new Int32Array(priority.length).fill(-1);
    this.size = 0;
  }

  addOrDecrease(item) {
    const { items, position, priority } = this;
    let i = position[item] === -1 ? this.size++ : position[item];
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (priority[items[parent]] <= priority[item]) break;
      items[i] = items[parent];
      position[items[i]] = i;
      i = parent;
    }
    items[i] = item;
    position[item] = i;
  }

  removeMin() {
    const { items, position, priority } = this;
    const min = items[0];
    const item = items[--this.size];
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= this.size) break;
      if (child + 1 < this.size && priority[items[child + 1]] < priority[items[child]]) child++;
      if (priority[item] <= priority[items[child]]) break;
      items[i] = items[child];
      position[items[i]] = i;
      i = child;
    }
    items[i] = item;
    position[item] = i;
    return min;
  }
}
