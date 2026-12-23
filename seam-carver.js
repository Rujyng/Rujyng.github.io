// Browser port of the Java seam carver (github.com/Rujyng/Seam_Carving): the same
// dual-gradient energy and dynamic programming, including how ties are broken.
// Dijkstra's algorithm is included as well, to compare speed.

const MIN_SIZE = 3; // the energy function needs 3 pixels in each dimension

const RED = 0xff0000ff; // ABGR, as canvas pixels read on little-endian machines

/**
 * A seam is { direction, path, energy }. A 'vertical' seam runs top to bottom, so removing it
 * makes the image narrower; path[y] is its column in row y. A 'horizontal' seam runs left to
 * right, and path[x] is its row in column x. `energy` is the average per pixel.
 */
export class SeamCarver {
  /** @param {Uint32Array} pixels one ABGR value per pixel, row by row */
  constructor(pixels, width, height) {
    this.width = width;
    this.height = height;
    this.stride = width; // row length in the buffers; stays the same as the image shrinks
    this.pixels = pixels.slice();
    this.energy = new Float64Array(pixels.length);
    this.from = new Int8Array(pixels.length); // step (-1, 0, 1) to the best pixel one line back
    this.maxEnergy = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const e = this.energyAt(x, y);
        this.energy[y * width + x] = e;
        if (e > this.maxEnergy) this.maxEnergy = e;
      }
    }
  }

  /** Dual-gradient energy: how sharply the color changes around a pixel. */
  energyAt(x, y) {
    const i = y * this.stride + x;
    return Math.sqrt(
      this.gradient(i, x, this.width, 1) + this.gradient(i, y, this.height, this.stride));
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

  /**
   * Describes the buffers as seen by a seam: it crosses `lines` rows (or columns), each
   * `size` pixels long. `along` and `across` are the buffer distances to the next line and
   * to the next pixel within a line.
   */
  layout(direction) {
    return direction === 'vertical'
      ? { lines: this.height, size: this.width, along: this.stride, across: 1 }
      : { lines: this.width, size: this.height, along: 1, across: this.stride };
  }

  canRemove(direction) {
    return this.layout(direction).size > MIN_SIZE;
  }

  /** Returns the lowest-energy seam in the given direction. */
  findSeam(direction, algorithm = 'dp') {
    const { end, total } = algorithm === 'dijkstra'
      ? this.searchDijkstra(direction)
      : this.searchDP(direction);

    // Follow `from` back from where the best seam ends
    const { lines, size } = this.layout(direction);
    const path = new Int32Array(lines);
    let position = end;
    for (let line = lines - 1; line >= 0; line--) {
      path[line] = position;
      position += this.from[line * size + position];
    }
    return { direction, path, energy: total / lines };
  }

  searchDP(direction) {
    const { lines, size, along, across } = this.layout(direction);
    const { energy, from } = this;
    let previous = new Float64Array(size); // cheapest total energy of a seam ending at each pixel
    let current = new Float64Array(size);
    for (let p = 0; p < size; p++) previous[p] = energy[p * across];

    for (let line = 1; line < lines; line++) {
      for (let p = 0, i = line * along; p < size; p++, i += across) {
        let best = previous[p], step = 0;
        if (p > 0 && previous[p - 1] <= best) { best = previous[p - 1]; step = -1; }
        if (p < size - 1 && previous[p + 1] <= best) { best = previous[p + 1]; step = 1; }
        current[p] = best + energy[i];
        from[line * size + p] = step;
      }
      [previous, current] = [current, previous];
    }

    let end = 0;
    for (let p = 1; p < size; p++) if (previous[p] <= previous[end]) end = p;
    return { end, total: previous[end] };
  }

  /**
   * The same search as a shortest-path problem: every pixel is a vertex with edges to the three
   * nearest pixels in the next line, and entering a pixel costs its energy. Finds a seam with the
   * same total energy as searchDP, but has to keep a priority queue of pixels in order.
   */
  searchDijkstra(direction) {
    const { lines, size, along, across } = this.layout(direction);
    const { energy, from } = this;
    const dist = new Float64Array(lines * size).fill(Infinity);
    const queue = new MinHeap(dist);
    for (let p = 0; p < size; p++) {
      dist[p] = energy[p * across];
      queue.addOrDecrease(p);
    }

    for (;;) {
      const vertex = queue.removeMin();
      const p = vertex % size;
      const line = (vertex - p) / size;
      if (line === lines - 1) return { end: p, total: dist[vertex] };
      for (let step = -1; step <= 1; step++) {
        if (p + step < 0 || p + step >= size) continue;
        const next = vertex + size + step;
        const d = dist[vertex] + energy[(line + 1) * along + (p + step) * across];
        if (d < dist[next]) {
          dist[next] = d;
          from[next] = -step;
          queue.addOrDecrease(next);
        }
      }
    }
  }

  removeSeam({ direction, path }) {
    const { pixels, energy, stride } = this;
    if (direction === 'vertical') {
      for (let y = 0; y < this.height; y++) {
        const gap = y * stride + path[y], end = y * stride + this.width;
        pixels.copyWithin(gap, gap + 1, end);
        energy.copyWithin(gap, gap + 1, end);
      }
      this.width--;
    } else {
      for (let x = 0; x < this.width; x++) {
        const end = (this.height - 1) * stride + x;
        for (let i = path[x] * stride + x; i < end; i += stride) {
          pixels[i] = pixels[i + stride];
          energy[i] = energy[i + stride];
        }
      }
      this.height--;
    }

    // Only pixels beside the seam (and the outer edges, which look two pixels in)
    // have new neighbors, so there is no need to recompute the whole image.
    const { lines, size } = this.layout(direction);
    const update = direction === 'vertical'
      ? (line, p) => { energy[line * stride + p] = this.energyAt(p, line); }
      : (line, p) => { energy[p * stride + line] = this.energyAt(line, p); };
    for (let line = 0; line < lines; line++) {
      const stop = Math.min(size - 1, path[line] + 2);
      for (let p = Math.max(0, path[line] - 3); p <= stop; p++) update(line, p);
      update(line, 0);
      update(line, size - 1);
    }
  }

  /**
   * Writes the current image (width x height) into `out`.
   * Optionally shows the energy map instead of the photo, and marks a seam in red.
   */
  render(out, { seam = null, showEnergy = false } = {}) {
    const { width, height, stride } = this;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * stride + x;
        let color = this.pixels[i];
        if (showEnergy) {
          // Square root lifts the midtones; a linear scale is almost entirely black
          const gray = this.maxEnergy ? Math.min(255, 255 * Math.sqrt(this.energy[i] / this.maxEnergy)) : 0;
          color = 0xff000000 | (gray << 16) | (gray << 8) | gray;
        }
        out[y * width + x] = color;
      }
    }
    if (seam) {
      seam.path.forEach((p, line) => {
        out[seam.direction === 'vertical' ? line * width + p : p * width + line] = RED;
      });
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
