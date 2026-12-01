import { Elysia } from 'elysia';
import { timingSafeEqual } from 'crypto';
import fs from 'fs';
import path from 'path';
import { isR2Enabled, uploadToR2 } from '../../services/r2.service';

/**
 * Hébergement des builds de jeux sur le VPS (remplace les releases GitHub, compatible dépôt privé).
 *
 *  GET  /api/games/files/:slug/:name   -> zip du jeu (public, comme les mises à jour)
 *  POST /api/games/files/:slug         -> publication d'une version (header x-update-token = UPDATE_PUBLISH_TOKEN)
 *                                         form-data : version, file (.zip/.exe), entryPoint (optionnel)
 *
 * Stockage : STORAGE_PATH/games/<slug>/<fichier> + meta.json { version, file, entryPoint, publishedAt }
 */

const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;
const SLUG_RE = /^[A-Za-z0-9_-]{1,64}$/;
const NAME_RE = /^[A-Za-z0-9._-]{1,200}$/;
const ALLOWED_EXT = ['.zip', '.exe'];
const VERSION_RE = /^v?\d+(?:\.\d+){0,3}(?:-[0-9A-Za-z.-]+)?$/;

export function gamesDir(): string {
    return path.resolve(process.env.STORAGE_PATH || './storage', 'games');
}

export interface HostedGameMeta {
    version: string;
    file: string;
    entryPoint?: string;
    publishedAt: string;
    r2Url?: string;
}

/** Métadonnées d'un jeu hébergé sur le VPS, ou null s'il n'y en a pas (le manifeste retombe alors sur GitHub). */
export function readHostedMeta(slug: string): HostedGameMeta | null {
    if (!SLUG_RE.test(slug)) return null;
    try {
        const meta = JSON.parse(fs.readFileSync(path.join(gamesDir(), slug, 'meta.json'), 'utf-8'));
        if (!meta?.file || !fs.existsSync(path.join(gamesDir(), slug, meta.file))) return null;
        return meta;
    } catch {
        return null;
    }
}

function tokenOk(provided: string | undefined): boolean {
    const expected = process.env.UPDATE_PUBLISH_TOKEN;
    if (!expected || expected.length < 32 || !provided) return false;
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
}

export const gameFilesRoutes = new Elysia({ prefix: '/api/games/files' })
    .get('/:slug/:name', ({ params: { slug, name }, set }) => {
        if (!SLUG_RE.test(slug) || !NAME_RE.test(name) || !ALLOWED_EXT.includes(path.extname(name).toLowerCase())) {
            set.status = 400;
            return { error: 'Nom invalide' };
        }
        const file = path.join(gamesDir(), slug, name);
        if (!fs.existsSync(file)) {
            set.status = 404;
            return { error: 'Fichier introuvable' };
        }
        set.headers['content-disposition'] = `attachment; filename="${name}"`;
        return Bun.file(file);
    })
    .post('/:slug', async ({ params: { slug }, request, headers, set }) => {
        if (!process.env.UPDATE_PUBLISH_TOKEN) {
            set.status = 503;
            return { error: 'Publication désactivée' };
        }
        if (!tokenOk(headers['x-update-token'])) {
            set.status = 401;
            return { error: 'Token invalide' };
        }
        if (!SLUG_RE.test(slug)) { set.status = 400; return { error: 'slug invalide' }; }

        const form = await request.formData();
        const version = String(form.get('version') || '');
        const entryPoint = String(form.get('entryPoint') || '');
        const file = form.get('file');
        if (!VERSION_RE.test(version)) { set.status = 400; return { error: 'version invalide' }; }
        if (!(file instanceof File)) { set.status = 400; return { error: 'file requis' }; }
        if (file.size > MAX_FILE_BYTES) { set.status = 413; return { error: 'fichier trop gros' }; }
        const name = path.basename(file.name);
        if (!NAME_RE.test(name) || !ALLOWED_EXT.includes(path.extname(name).toLowerCase())) {
            set.status = 400;
            return { error: 'nom de fichier invalide (.zip ou .exe)' };
        }
        if (entryPoint && !/^[A-Za-z0-9 ._()-]{1,120}\.exe$/.test(entryPoint)) {
            set.status = 400;
            return { error: 'entryPoint invalide' };
        }

        const dir = path.join(gamesDir(), slug);
        fs.mkdirSync(dir, { recursive: true });
        await Bun.write(path.join(dir, name), file);

        let r2Url: string | undefined;
        if (isR2Enabled()) {
            try {
                const uploadedUrl = await uploadToR2(
                    `games/${slug}/${name}`,
                    file,
                    file.type || 'application/octet-stream'
                );
                if (uploadedUrl) {
                    r2Url = uploadedUrl;
                }
            } catch (err: any) {
                console.error(`[R2] Échec upload games/${slug}/${name} (backup VPS conservé):`, err?.message || err);
            }
        }

        const meta: HostedGameMeta = {
            version,
            file: name,
            entryPoint: entryPoint || undefined,
            publishedAt: new Date().toISOString(),
            ...(r2Url ? { r2Url } : {})
        };
        const tmp = path.join(dir, 'meta.json.tmp');
        fs.writeFileSync(tmp, JSON.stringify(meta, null, 2));
        fs.renameSync(tmp, path.join(dir, 'meta.json'));
        return { success: true, ...meta };
    });
