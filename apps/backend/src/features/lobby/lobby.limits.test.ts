import { describe, expect, test } from 'bun:test';
import { LOBBY_LIMITS, lobbyService } from './lobby.service';

/** In-memory lobby store bounds: no database is needed. */
describe('lobby limits', () => {
    test('a user cannot hold more than the allowed number of lobbies', () => {
        const userId = 'limits-owner';
        const created = Array.from({ length: LOBBY_LIMITS.maxLobbiesPerUser }, (_, i) => lobbyService.createLobby(`s${i}`, userId));

        expect(created.every((id) => typeof id === 'string' && id.length === 8)).toBe(true);
        expect(new Set(created).size).toBe(created.length);
        expect(lobbyService.createLobby('extra', userId)).toBeNull();

        lobbyService.leaveLobby('s0', userId);
        expect(lobbyService.createLobby('again', userId)).not.toBeNull();
    });

    test('a lobby refuses players once full and never lists a player twice', () => {
        const lobbyId = lobbyService.createLobby('host', 'limits-host')!;
        expect(lobbyService.joinLobby(lobbyId, 'host', 'limits-host')).toBe('joined');
        for (let i = 1; i < LOBBY_LIMITS.maxPlayersPerLobby; i++) {
            expect(lobbyService.joinLobby(lobbyId, `p${i}`, `limits-player-${i}`)).toBe('joined');
        }

        expect(lobbyService.joinLobby(lobbyId, 'late', 'limits-late')).toBe('full');
        expect(lobbyService.getPlayers(lobbyId)).toHaveLength(LOBBY_LIMITS.maxPlayersPerLobby);
    });

    test('joining an unknown lobby reports it', () => {
        expect(lobbyService.joinLobby('nope', 's', 'u')).toBe('not_found');
    });
});
