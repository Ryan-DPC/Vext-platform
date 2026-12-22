
import { Review } from './review.model';
import { GamesService } from '../games/games.service';

export class ReviewsService {
    static async addReview(userId: string, gameId: string, rating: number, content: string) {
        // Defense in depth: never trust the transport layer for a value that feeds the rating average.
        const cleanRating = Math.round(Number(rating));
        if (!Number.isInteger(cleanRating) || cleanRating < 1 || cleanRating > 5) {
            throw new Error('La note doit être un entier entre 1 et 5.');
        }
        const cleanContent = String(content ?? '').trim();
        if (!cleanContent || cleanContent.length > 1000) {
            throw new Error('Le commentaire est requis (1000 caractères maximum).');
        }

        // Resolve Game ID (could be 'EtherChess' slug or ObjectId)
        const game = await GamesService.getGameByName(gameId);
        if (!game) throw new Error('Game not found');

        // Allow passing either _id or id from the game object
        const resolvedGameId = String(game.folder_name || game.id || game._id);

        // Check if already reviewed
        const existing = await Review.findOne({ user_id: userId, game_id: resolvedGameId });
        if (existing) throw new Error('You have already reviewed this game');

        return await Review.create({ user_id: userId, game_id: resolvedGameId, rating: cleanRating, content: cleanContent });
    }

    static async getGameReviews(gameId: string) {
        // Resolve Game ID
        const game = await GamesService.getGameByName(gameId);
        if (!game) {
            return [];
        }

        const resolvedGameId = String(game.folder_name || game.id || game._id);

        const reviews = await Review.find({ game_id: resolvedGameId })
            .populate('user_id', 'username profile_pic')
            .sort({ created_at: -1 })
            .lean();

        // Transform populate result
        return reviews.map((r: any) => ({
            id: r._id,
            user_id: {
                id: r.user_id._id,
                username: r.user_id.username,
                profile_pic: r.user_id.profile_pic
            },
            rating: r.rating,
            content: r.content,
            created_at: r.created_at
        }));
    }
}
