import { describe, expect, test } from 'bun:test';
import { filterGames } from './games.service';

const sampleGames = [
    { game_name: 'Chess Arena', genre: 'Strategy', price: 0, rating: 4.8, developer: 'Vext' },
    { game_name: 'Cyber Racer', genre: 'Racing, Arcade', price: 20, rating: 4.2, developer: 'Neon' },
    { game_name: 'Dungeon Quest', genre: 'RPG', price: 35, rating: 3.5, developer: 'OldSchool' }
];

describe('filterGames (recherche avancée marketplace)', () => {
    test('filtre par genre, prix min/max et note minimale', () => {
        const res = filterGames(sampleGames, {
            genre: 'racing',
            minPrice: 10,
            maxPrice: 30,
            minRating: 4.0
        });
        expect(res.map(g => g.game_name)).toEqual(['Cyber Racer']);
    });

    test('filtre par mot-clé et trie par prix décroissant', () => {
        const res = filterGames(sampleGames, {
            q: 'e',
            sort: 'price_desc'
        });
        expect(res.map(g => g.game_name)).toEqual(['Dungeon Quest', 'Cyber Racer', 'Chess Arena']);
    });
});
