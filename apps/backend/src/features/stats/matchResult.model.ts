import mongoose, { Schema, Document } from 'mongoose';

export type MatchOutcome = 'win' | 'loss' | 'draw';

/**
 * Result of one match. By default it comes from the game client of the player it belongs to: self-reported,
 * so it is kept as history and never counted in stats, rankings or rewards. `verified` marks the results
 * that a trusted dedicated server reported.
 */
export interface IMatchResult extends Document {
    userId: mongoose.Types.ObjectId;
    gameKey: string;
    lobbyId?: string;
    outcome: MatchOutcome;
    teamScore: number;
    opponentScore: number;
    playedAt: Date;
    verified?: boolean;
}

const matchResultSchema = new Schema({
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    gameKey: { type: String, required: true },
    lobbyId: { type: String },
    outcome: { type: String, enum: ['win', 'loss', 'draw'], required: true },
    teamScore: { type: Number, required: true, min: 0 },
    opponentScore: { type: Number, required: true, min: 0 },
    playedAt: { type: Date, required: true, default: Date.now },
    verified: { type: Boolean }
}, {
    timestamps: true
});

matchResultSchema.index({ userId: 1, gameKey: 1, playedAt: -1 });
// Player records and leaderboards read verified results only.
matchResultSchema.index({ gameKey: 1, userId: 1 }, { partialFilterExpression: { verified: true } });
// One result per player and lobby: a retried request never counts twice.
matchResultSchema.index({ userId: 1, gameKey: 1, lobbyId: 1 }, { unique: true, partialFilterExpression: { lobbyId: { $type: 'string' } } });

export const MatchResult = mongoose.model<IMatchResult>('MatchResult', matchResultSchema);
