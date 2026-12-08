import { describe, expect, test } from 'bun:test';
import lobbyService from './lobby.service';
import { VersionCheckerJob } from '../jobs/version-checker.job';
import { stickArenaManager } from '../features/stick-arena/stick-arena.socket';

describe('Server logic regression checks', () => {
    test('LobbyService prevents duplicate joins in same lobby and leaves prior lobby on create/join', () => {
        const s1 = 'reg-sock-1';
        const s2 = 'reg-sock-2';
        try {
            const lobbyA = lobbyService.createLobby(s1);
            expect(lobbyService.getPlayers(lobbyA)).toEqual([s1]);

            // Duplicate self-join rejected
            expect(lobbyService.joinLobby(lobbyA, s1)).toBe(false);
            expect(lobbyService.getPlayers(lobbyA)).toEqual([s1]);

            // Creating a new lobby leaves lobbyA cleanly
            const lobbyB = lobbyService.createLobby(s1);
            expect(lobbyB).not.toBe(lobbyA);
            expect(lobbyService.getPlayers(lobbyA)).toEqual([]);
            expect(lobbyService.getPlayers(lobbyB)).toEqual([s1]);

            // s2 joins lobbyA (created earlier for s2) then switches to lobbyB
            const lobbyC = lobbyService.createLobby(s2);
            expect(lobbyService.joinLobby(lobbyB, s2)).toBe(true);
            expect(lobbyService.getPlayers(lobbyC)).toEqual([]);
            expect(lobbyService.getPlayers(lobbyB)).toEqual([s1, s2]);
        } finally {
            lobbyService.leaveLobby(s1);
            lobbyService.leaveLobby(s2);
        }
    });

    test('VersionCheckerJob.compareVersions normalizes v prefixes and pre-release suffixes', () => {
        const job = new VersionCheckerJob();
        expect(job.compareVersions('v1.2.3', '1.2.3')).toBe(0);
        expect(job.compareVersions('V1.2.10', 'v1.2.2')).toBe(1);
        expect(job.compareVersions('1.0.0-beta.1', '1.0.0')).toBe(0);
        expect(job.compareVersions('v2.0.0-rc.1', '1.9.9')).toBe(1);
        expect(job.compareVersions('1.4.0', 'v1.5.0')).toBe(-1);
    });

    test('StickArena enforces authenticated socket userId instead of forged payload.userId', () => {
        const sentA: any[] = [];
        const sentB: any[] = [];
        const wsA = {
            id: 'ws-a',
            data: { userId: 'auth-user-a' },
            send: (msg: string) => sentA.push(JSON.parse(msg)),
            subscribe: () => {},
            unsubscribe: () => {},
        };
        const wsB = {
            id: 'ws-b',
            data: {},
            send: (msg: string) => sentB.push(JSON.parse(msg)),
            subscribe: () => {},
            unsubscribe: () => {},
        };

        try {
            stickArenaManager.handleMessage(wsA, 'stick-arena:join', { userId: 'spoofed-admin' });
            expect(wsA.data.userId).toBe('auth-user-a');
            expect(sentA[0]).toEqual({ type: 'stick-arena:joined', data: { userId: 'auth-user-a' } });

            stickArenaManager.handleMessage(wsB, 'stick-arena:join', { userId: 'spoofed-other' });
            expect((wsB.data as any).userId).toBe('ws-b');
            expect(sentB[0]).toEqual({ type: 'stick-arena:joined', data: { userId: 'ws-b' } });

            stickArenaManager.handleMessage(wsA, 'stick-arena:findMatch', { userId: 'spoofed-match' });
            stickArenaManager.handleMessage(wsB, 'stick-arena:findMatch', { userId: 'spoofed-match-2' });

            const matchMsgA = sentA.find((m) => m.type === 'stick-arena:matchFound');
            const matchMsgB = sentB.find((m) => m.type === 'stick-arena:matchFound');
            expect(matchMsgA?.data?.opponentId).toBe('ws-b');
            expect(matchMsgB?.data?.opponentId).toBe('auth-user-a');
        } finally {
            stickArenaManager.handleDisconnect(wsA);
            stickArenaManager.handleDisconnect(wsB);
        }
    });
});
