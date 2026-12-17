import mongoose, { Schema } from 'mongoose';

/**
 * Server-side cache of resolved game artwork.
 * One document per lookup key (`steam:<appid>` or `title:<normalized name>`).
 * A null poster/header is a cached miss: it is retried once `expires_at` is reached.
 */
const gameArtworkSchema = new Schema({
    key: { type: String, required: true, unique: true, index: true },
    poster: { type: String, default: null },   // vertical 600x900 cover
    header: { type: String, default: null },   // landscape banner, last-resort image
    source: { type: String, default: 'none' }, // steam | steam-cdn | steamgriddb | none
    name: { type: String, default: null },     // store name, when the catalog knows it
    steamgriddb_tried: { type: Boolean, default: false },
    chain_version: { type: Number, default: 1 },
    resolved_at: { type: Date, required: true },
    expires_at: { type: Date, required: true, index: true }
}, { versionKey: false });

export const GameArtwork = mongoose.models.GameArtwork || mongoose.model('GameArtwork', gameArtworkSchema);
