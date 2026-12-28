async function after<T>(others: ReadonlyArray<Promise<unknown> | undefined>, work: () => Promise<T>): Promise<T> {
  await Promise.allSettled(others);
  return work();
}

/**
 * Lets any number of readers use a path, or one writer, in the order they asked. Chrome replaces a file in
 * two steps, and between them the file is missing or empty; a reader must wait for that to pass.
 */
export class PathLock {
  private readonly writers = new Map<string, Promise<unknown>>();
  private readonly readers = new Map<string, Set<Promise<unknown>>>();

  async read<T>(path: string, work: () => Promise<T>): Promise<T> {
    const writer = this.writers.get(path);
    const reading = writer ? after([writer], work) : work();
    const all = this.readers.get(path) ?? new Set();
    this.readers.set(path, all.add(reading));
    try {
      return await reading;
    } finally {
      all.delete(reading);
      if (all.size === 0) this.readers.delete(path);
    }
  }

  async write<T>(path: string, work: () => Promise<T>): Promise<T> {
    const writing = after([this.writers.get(path), ...(this.readers.get(path) ?? [])], work);
    this.writers.set(path, writing);
    try {
      return await writing;
    } finally {
      if (this.writers.get(path) === writing) this.writers.delete(path);
    }
  }
}
