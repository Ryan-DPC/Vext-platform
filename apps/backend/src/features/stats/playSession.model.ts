import mongoose, { Schema, Document } from 'mongoose';

export interface IPlaySession extends Document {
    userId: mongoose.Types.ObjectId;
    gameId?: mongoose.Types.ObjectId;
    gameKey?: string;   // ex. "vext:breachline-overclock", "steam:730"
    gameName?: string;
    startTime: Date;
    endTime?: Date;
    duration: number; // In seconds
    platform: string;
}

const playSessionSchema = new Schema({
    userId: {
        type: Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        index: true
    },
    gameId: {
        type: Schema.Types.ObjectId,
        ref: 'Game',
        required: false,
        index: true
    },
    gameKey: {
        type: String,
        index: true
    },
    gameName: {
        type: String
    },
    startTime: {
        type: Date,
        required: true,
        default: Date.now
    },
    endTime: {
        type: Date
    },
    duration: {
        type: Number, // In seconds
        default: 0
    },
    platform: {
        type: String,
        default: 'desktop'
    }
}, {
    timestamps: true
});

// Index for efficiently querying sessions by date range (activity graph)
playSessionSchema.index({ userId: 1, startTime: -1 });
// Session ouverte la plus récente d'un jeu (heartbeats de présence)
playSessionSchema.index({ userId: 1, gameKey: 1, endTime: -1 });

export const PlaySession = mongoose.model<IPlaySession>('PlaySession', playSessionSchema);
