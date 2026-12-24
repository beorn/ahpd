import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { ResourceProvider } from '@ahpd/sdk';

export const MEDIA_SCHEME = 'messaging-media';

export interface StoredMediaMeta {
  id: string;
  mime: string;
  filename?: string;
  /** Stored binary filename inside the media store directory (e.g. `med-xxx.jpg`). */
  diskName?: string;
  size: number;
  conversationId?: string;
  createdAt: string;
}

export interface MediaStore {
  save(params: {
    bytes: Uint8Array;
    mime: string;
    filename?: string;
    conversationId?: string;
  }): Promise<StoredMediaMeta>;
  read(id: string): Promise<{ meta: StoredMediaMeta; bytes: Uint8Array } | undefined>;
  /** Resolve the absolute on-disk path for a stored media item, if present. */
  pathOf(id: string): Promise<string | undefined>;
}

const SAFE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/webm': 'webm',
  'audio/wav': 'wav',
  'audio/aac': 'aac',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/csv': 'csv',
  'application/json': 'json',
};

const safeFileExt = (filename: string | undefined): string | undefined => {
  if (filename === undefined) return undefined;
  const raw = extname(filename.trim()).slice(1).toLowerCase();
  return /^[a-z0-9]{1,8}$/.test(raw) ? raw : undefined;
};

export function extensionForMime(mime: string): string {
  const base = (mime.split(';')[0] ?? '').trim().toLowerCase();
  return EXT_BY_MIME[base] ?? 'bin';
}

/** Build a canonical `messaging-media://<id>/<filename>` URI with an extension so clients sniff its media type. */
export function mediaUriOf(id: string, mime: string, filename?: string): string {
  const rawName = (filename ?? '').trim().replace(/[^a-z0-9._-]/gi, '_');
  const safeName = rawName !== '' && rawName.includes('.')
    ? rawName
    : `${rawName || id}.${extensionForMime(mime)}`;
  return `${MEDIA_SCHEME}://${id}/${safeName}`;
}

/** Extract the stored media id from `messaging-media://<id>` or `messaging-media://<id>/<filename>`. */
export function mediaIdFromUri(uri: string): string | undefined {
  const stripped = uri.replace(/^messaging-media:\/\//i, '').split(/[?#]/)[0] ?? '';
  const id = stripped.split('/')[0] ?? '';
  return SAFE_ID.test(id) ? id : undefined;
}

/** Stores inbound/outbound messaging media binaries under `<configDir>/messaging-media/`. */
export function createMediaStore(dir: string): MediaStore {
  const resolveBinaryPath = async (id: string, meta: StoredMediaMeta): Promise<string | undefined> => {
    const candidates = [
      ...(meta.diskName !== undefined && meta.diskName !== '' ? [join(dir, meta.diskName)] : []),
      join(dir, `${id}.bin`),
    ];
    for (const candidate of candidates) {
      try {
        await access(candidate);
        return candidate;
      }
      catch { /* try next candidate */ }
    }
    return undefined;
  };

  return {
    save: async ({ bytes, mime, filename, conversationId }) => {
      await mkdir(dir, { recursive: true });
      const id = `med-${randomUUID().slice(0, 12)}`;
      const mimeExt = extensionForMime(mime);
      const ext = mimeExt !== 'bin' ? mimeExt : (safeFileExt(filename) ?? 'bin');
      const diskName = `${id}.${ext}`;
      const meta: StoredMediaMeta = {
        id,
        mime: mime || 'application/octet-stream',
        ...(filename === undefined || filename === '' ? {} : { filename }),
        diskName,
        size: bytes.byteLength,
        ...(conversationId === undefined ? {} : { conversationId }),
        createdAt: new Date().toISOString(),
      };
      await writeFile(join(dir, diskName), bytes);
      await writeFile(join(dir, `${id}.json`), JSON.stringify(meta, null, 2), 'utf8');
      return meta;
    },

    read: async (id) => {
      if (!SAFE_ID.test(id)) return undefined;
      try {
        const rawMeta = await readFile(join(dir, `${id}.json`), 'utf8');
        const meta = JSON.parse(rawMeta) as StoredMediaMeta;
        const binPath = await resolveBinaryPath(id, meta);
        if (binPath === undefined) return undefined;
        const bytes = await readFile(binPath);
        return { meta, bytes };
      }
      catch {
        return undefined;
      }
    },

    pathOf: async (id) => {
      if (!SAFE_ID.test(id)) return undefined;
      try {
        const rawMeta = await readFile(join(dir, `${id}.json`), 'utf8');
        const meta = JSON.parse(rawMeta) as StoredMediaMeta;
        return await resolveBinaryPath(id, meta);
      }
      catch {
        return undefined;
      }
    },
  };
}

/** Read-only AHP `ResourceProvider` serving `messaging-media://<id>/<filename>` to AHP sessions and Inbox. */
export function mediaResourceProvider(store: MediaStore): ResourceProvider {
  return {
    describe: () => ({
      title: 'Messaging Media',
      description: 'Images, audio, video, and files exchanged over bridged messaging conversations.',
    }),
    read: async (uri) => {
      const id = mediaIdFromUri(uri);
      if (id === undefined) throw new Error(`Invalid messaging media URI: ${uri}`);
      const found = await store.read(id);
      if (found === undefined) throw new Error(`Messaging media ${id} not found`);
      return {
        data: Buffer.from(found.bytes).toString('base64'),
        encoding: 'base64',
        contentType: found.meta.mime,
        size: found.meta.size,
      };
    },
    resolve: async (uri) => {
      const id = mediaIdFromUri(uri);
      if (id === undefined) throw new Error(`Invalid messaging media URI: ${uri}`);
      const found = await store.read(id);
      if (found === undefined) throw new Error(`Messaging media ${id} not found`);
      return {
        uri: mediaUriOf(found.meta.id, found.meta.mime, found.meta.filename),
        type: 'file',
        size: found.meta.size,
        ctime: found.meta.createdAt,
        mtime: found.meta.createdAt,
      };
    },
  };
}
