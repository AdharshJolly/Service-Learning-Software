import { randomBytes, createHash } from 'node:crypto';
import { link, lstat, mkdir, open, readdir, readFile, rename, rm, stat, unlink } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { StorageError } from './errors';
import { assertKey, isSafeStorageKey } from './keys';
import type { ManagedArtifactStorage, PutOptions, StorageNamespace } from './types';

const TEMP_MARKER = '.tmp-';

const sha256Hex = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const errno = (err: unknown) => (err as NodeJS.ErrnoException).code;

/**
 * Filesystem adapter: one directory per namespace root. Writes go to a temp file in the destination
 * directory, are fsynced, then published without overwriting, so readers never observe a partial object
 * and a crash leaves at most a `.tmp-*` file (never a truncated blob under a real key).
 * Suitable for a single host; multi-instance deployments should select STORAGE_PROVIDER=s3.
 */
export class LocalDiskStorage implements ManagedArtifactStorage {
  readonly provider = 'local' as const;
  private readonly root: string;

  /** namespace=null accepts either namespace (unscoped; used by tests). The factory always scopes a store to one namespace. */
  constructor(root: string, readonly namespace: StorageNamespace | null = null) {
    this.root = resolve(root);
  }

  /** Strict key shape + namespace AND a resolved-path containment check (defence in depth against traversal). */
  private pathFor(key: string): string {
    assertKey(key, this.namespace);
    const full = resolve(this.root, key);
    if (!full.startsWith(this.root + sep)) throw new StorageError('INVALID_KEY', 'Unsafe storage key');
    return full;
  }

  async put(key: string, data: Uint8Array, options: PutOptions = {}): Promise<void> {
    const full = this.pathFor(key);
    if (options.expectedSha256 !== undefined && sha256Hex(data) !== options.expectedSha256.toLowerCase()) {
      throw new StorageError('INTEGRITY', 'Content hash does not match the expected SHA-256');
    }
    try {
      await mkdir(dirname(full), { recursive: true, mode: 0o700 });
      const tmp = `${full}${TEMP_MARKER}${randomBytes(6).toString('hex')}`;
      try {
        // 'wx': the temp name is unique; never follows or overwrites anything pre-existing.
        const handle = await open(tmp, 'wx', 0o600);
        try {
          await handle.writeFile(data);
          await handle.sync();
        } finally {
          await handle.close();
        }
        if ((await stat(tmp)).size !== data.length) throw new StorageError('INTEGRITY', 'Stored size does not match the written size');
        await this.publishWithoutOverwrite(tmp, full);
      } finally {
        await rm(tmp, { force: true });
      }
    } catch (err) {
      if (err instanceof StorageError) throw err;
      throw new StorageError('UNAVAILABLE', 'Local storage write failed', { cause: err });
    }
  }

  /** Atomic create-if-absent: hard link fails with EEXIST when the target exists; rename is the fallback where links are unsupported. */
  private async publishWithoutOverwrite(tmp: string, full: string): Promise<void> {
    try {
      await link(tmp, full);
    } catch (err) {
      if (errno(err) === 'EEXIST') throw new StorageError('ALREADY_EXISTS', 'Object already exists');
      if (!['EPERM', 'ENOSYS', 'ENOTSUP', 'EXDEV', 'EOPNOTSUPP'].includes(errno(err) ?? '')) throw err;
      if (await this.isFile(full)) throw new StorageError('ALREADY_EXISTS', 'Object already exists');
      await rename(tmp, full);
    }
  }

  private async isFile(full: string): Promise<boolean> {
    try {
      return (await lstat(full)).isFile(); // lstat: a symlink planted under the root is not "a file" we stored
    } catch (err) {
      if (errno(err) === 'ENOENT') return false;
      throw err;
    }
  }

  async get(key: string): Promise<Uint8Array | null> {
    const full = this.pathFor(key);
    try {
      if (!(await this.isFile(full))) return null;
      return new Uint8Array(await readFile(full));
    } catch (err) {
      if (errno(err) === 'ENOENT') return null;
      throw new StorageError('UNAVAILABLE', 'Local storage read failed', { cause: err });
    }
  }

  async delete(key: string): Promise<void> {
    const full = this.pathFor(key);
    try {
      await rm(full, { force: true });
    } catch (err) {
      throw new StorageError('UNAVAILABLE', 'Local storage delete failed', { cause: err });
    }
  }

  async exists(key: string): Promise<boolean> {
    const full = this.pathFor(key);
    try {
      return await this.isFile(full);
    } catch (err) {
      throw new StorageError('UNAVAILABLE', 'Local storage check failed', { cause: err });
    }
  }

  async stat(key: string): Promise<{ sizeBytes: number } | null> {
    const full = this.pathFor(key);
    try {
      if (!(await this.isFile(full))) return null;
      return { sizeBytes: (await stat(full)).size };
    } catch (err) {
      if (errno(err) === 'ENOENT') return null;
      throw new StorageError('UNAVAILABLE', 'Local storage stat failed', { cause: err });
    }
  }

  async ping(): Promise<void> {
    try {
      await mkdir(this.root, { recursive: true, mode: 0o700 });
      const probe = resolve(this.root, `${TEMP_MARKER}ping-${randomBytes(4).toString('hex')}`);
      const handle = await open(probe, 'wx', 0o600);
      await handle.close();
      await unlink(probe);
    } catch (err) {
      throw new StorageError('UNAVAILABLE', 'Local storage directory is not writable', { cause: err });
    }
  }

  async *list(): AsyncIterable<string> {
    for (const ns of this.namespaces()) {
      const dir = resolve(this.root, ns);
      let names: string[];
      try {
        names = await readdir(dir);
      } catch (err) {
        if (errno(err) === 'ENOENT') continue;
        throw new StorageError('UNAVAILABLE', 'Local storage listing failed', { cause: err });
      }
      for (const name of names) {
        const key = `${ns}/${name}`;
        if (isSafeStorageKey(key)) yield key; // skips .tmp-* leftovers and anything foreign
      }
    }
  }

  async *listWithAge(): AsyncIterable<{ key: string; lastModified: Date }> {
    for await (const key of this.list()) {
      try {
        yield { key, lastModified: new Date((await stat(resolve(this.root, key))).mtimeMs) };
      } catch (err) {
        if (errno(err) === 'ENOENT') continue; // deleted while listing
        throw new StorageError('UNAVAILABLE', 'Local storage listing failed', { cause: err });
      }
    }
  }

  private namespaces(): StorageNamespace[] {
    return this.namespace ? [this.namespace] : ['evidence', 'reports'];
  }

  /** Names in a namespace directory; a missing directory is simply empty. */
  private async namespaceEntries(ns: StorageNamespace): Promise<{ dir: string; names: string[] }> {
    const dir = resolve(this.root, ns);
    try {
      return { dir, names: await readdir(dir) };
    } catch (err) {
      if (errno(err) === 'ENOENT') return { dir, names: [] };
      throw new StorageError('UNAVAILABLE', 'Local storage cleanup failed', { cause: err });
    }
  }

  /** Removes one stale temp file; true when removed. Races with another cleanup or writer leave the file alone. */
  private async removeIfStale(full: string, olderThanMs: number): Promise<boolean> {
    try {
      // Clamp: filesystem timestamps can sit a few ms ahead of Date.now().
      if (Math.max(0, Date.now() - (await stat(full)).mtimeMs) < olderThanMs) return false;
      await rm(full, { force: true });
      return true;
    } catch {
      return false;
    }
  }

  /** Explicit cleanup of temp files abandoned by a crash mid-write. Never touches real keys. Returns the count removed. */
  async purgeStaleTemp(olderThanMs = 60 * 60 * 1000): Promise<number> {
    let removed = 0;
    await Array.from(this.namespaces()).reduce<Promise<void>>((prev, ns) => prev.then(async () => {
      const { dir, names } = await this.namespaceEntries(ns);
      await names.filter((name) => name.includes(TEMP_MARKER)).reduce<Promise<void>>((p, name) => p.then(async () => {
        if (await this.removeIfStale(resolve(dir, name), olderThanMs)) removed += 1;
      }), Promise.resolve());
    }), Promise.resolve());
    return removed;
  }
}

