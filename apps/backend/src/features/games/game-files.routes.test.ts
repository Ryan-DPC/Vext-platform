import { describe, expect, test, beforeAll } from 'bun:test';
import fs from 'fs';
import os from 'os';
import path from 'path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vext-games-'));
process.env.STORAGE_PATH = dir;
process.env.UPDATE_PUBLISH_TOKEN = 'x'.repeat(40);

const { gameFilesRoutes, readHostedMeta } = await import('./game-files.routes');

const post = (slug: string, form: FormData, token = 'x'.repeat(40)) =>
    gameFilesRoutes.handle(new Request(`http://localhost/api/games/files/${slug}`, { method: 'POST', headers: { 'x-update-token': token }, body: form }));

function form(file = new File(['zipdata'], 'Game.zip'), version = 'v1.0.0') {
    const f = new FormData();
    f.set('version', version);
    f.set('file', file);
    return f;
}

describe('game files', () => {
    test('refuse sans token valide', async () => {
        expect((await post('Chess', form(), 'bad')).status).toBe(401);
    });
    test('refuse un slug ou un nom dangereux', async () => {
        expect((await post('..', form())).status).toBeGreaterThanOrEqual(400);
        expect((await post('Chess', form(new File(['x'], 'evil.sh')))).status).toBe(400);
        const res = await gameFilesRoutes.handle(new Request('http://localhost/api/games/files/Chess/..%2F..%2Fetc'));
        expect(res.status).toBeGreaterThanOrEqual(400);
    });
    test('publie puis sert le fichier', async () => {
        expect((await post('Chess', form())).status).toBe(200);
        expect(readHostedMeta('Chess')?.version).toBe('v1.0.0');
        const res = await gameFilesRoutes.handle(new Request('http://localhost/api/games/files/Chess/Game.zip'));
        expect(res.status).toBe(200);
        expect(await res.text()).toBe('zipdata');
    });
    test('jeu inconnu : pas de métadonnées', () => {
        expect(readHostedMeta('Nope')).toBeNull();
    });
});
