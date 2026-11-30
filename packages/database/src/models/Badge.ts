import mongoose, { Document, Schema, Model } from 'mongoose';

export type BadgeRarity = 'common' | 'rare' | 'epic' | 'legendary';

export interface IBadge extends Document {
    slug: string;
    name: string;
    description: string;
    icon: string;
    rarity: BadgeRarity;
    created_at: Date;
    updated_at: Date;
}

export interface IUserBadge extends Document {
    user_id: mongoose.Types.ObjectId;
    badge_slug: string;
    awarded_at: Date;
}

const badgeSchema = new Schema<IBadge>(
    {
        slug: { type: String, required: true, unique: true, index: true },
        name: { type: String, required: true },
        description: { type: String, required: true },
        icon: { type: String, default: '🏆' },
        rarity: {
            type: String,
            enum: ['common', 'rare', 'epic', 'legendary'],
            default: 'common'
        }
    },
    { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } }
);

const userBadgeSchema = new Schema<IUserBadge>({
    user_id: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    badge_slug: { type: String, required: true, index: true },
    awarded_at: { type: Date, default: Date.now }
});

userBadgeSchema.index({ user_id: 1, badge_slug: 1 }, { unique: true });

export const BadgeModel: Model<IBadge> =
    mongoose.models.Badge || mongoose.model<IBadge>('Badge', badgeSchema);

export const UserBadgeModel: Model<IUserBadge> =
    mongoose.models.UserBadge || mongoose.model<IUserBadge>('UserBadge', userBadgeSchema);
