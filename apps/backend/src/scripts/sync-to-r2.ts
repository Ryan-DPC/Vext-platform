import fs from 'fs';
import path from 'path';
import { getR2PublicUrl, isR2Enabled, uploadToR2 } from '../services/r2.service';

const MIME_BY_EXT: Record<string, string> = {
    '.zip': 'application/zip',
    '.exe': 'application/vnd.microsoft.portable-executable',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.json': 'application/json'
};

function walkFiles(dir: string): string[] {
    if (!fs.existsSync(dir)) return [];
    const results: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            results.push(...walkFiles(fullPath));
        } else if (entry.isFile()) {
            results.push(fullPath);
        }
    }
    return results;
}

async function main() {
    if (!isR2Enabled()) {
        console.error(
            '[R2 Sync] Variables R2 manquantes. Définissez R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET et R2_PUBLIC_URL.'
        );
        process.exit(1);
    }

    const storageRoot = path.resolve(process.env.STORAGE_PATH || './storage');
    if (!fs.existsSync(storageRoot)) {
        console.log(`[R2 Sync] Dossier inexistant : ${storageRoot}`);
        return;
    }

    const files = walkFiles(storageRoot);
    let uploaded = 0;
    let metasUpdated = 0;

    for (const filePath of files) {
        const baseName = path.basename(filePath);
        if (baseName === 'meta.json' || baseName.endsWith('.tmp')) continue;

        const relPosix = path.relative(storageRoot, filePath).split(path.sep).join('/');
        const ext = path.extname(filePath).toLowerCase();
        const mime = MIME_BY_EXT[ext] || 'application/octet-stream';

        const bytes = await Bun.file(filePath).arrayBuffer();
        const url = await uploadToR2(relPosix, bytes, mime);
        uploaded++;
        console.log(`[R2 Sync] OK (${uploaded}) ${relPosix} -> ${url}`);
    }

    // Met à jour les meta.json des jeux déjà présents sur le VPS pour y enregistrer r2Url
    const gamesRoot = path.join(storageRoot, 'games');
    if (fs.existsSync(gamesRoot)) {
        for (const entry of fs.readdirSync(gamesRoot, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            const metaPath = path.join(gamesRoot, entry.name, 'meta.json');
            if (!fs.existsSync(metaPath)) continue;

            try {
                const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
                if (meta?.file) {
                    const r2Url = getR2PublicUrl(`games/${entry.name}/${meta.file}`);
                    if (r2Url && meta.r2Url !== r2Url) {
                        meta.r2Url = r2Url;
                        const tmp = `${metaPath}.tmp`;
                        fs.writeFileSync(tmp, JSON.stringify(meta, null, 2));
                        fs.renameSync(tmp, metaPath);
                        metasUpdated++;
                    }
                }
            } catch (err: any) {
                console.warn(`[R2 Sync] Impossible de mettre à jour ${metaPath}:`, err?.message || err);
            }
        }
    }

    console.log(`[R2 Sync] Terminé : ${uploaded} fichier(s) envoyé(s), ${metasUpdated} meta.json mis à jour (backup VPS conservé).`);
}

main().catch((err) => {
    console.error('[R2 Sync] Erreur fatale:', err);
    process.exit(1);
});
