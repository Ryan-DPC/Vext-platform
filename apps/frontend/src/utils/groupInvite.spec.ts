import { describe, expect, it, vi, afterEach } from 'vitest';
import axios from 'axios';
import {
    acceptGroupInvite,
    clearGroupInviteCache,
    declineGroupInvite,
    fetchGroupInvite,
    fetchGroupInviteCached,
    parseGroupInviteLink,
    rememberGroupInvite
} from './groupInvite';

describe('parseGroupInviteLink', () => {
    it('parses production hash-router invite links with prefix text', () => {
        const parsed = parseGroupInviteLink(
            'Rejoins mon groupe "Raid Team" : https://hoopslive.ch/vext/#/groups/invite/abcDEF12_34-56'
        );
        expect(parsed).toEqual({
            token: 'abcDEF12_34-56',
            url: 'https://hoopslive.ch/vext/#/groups/invite/abcDEF12_34-56',
            prefixText: 'Rejoins mon groupe "Raid Team" :'
        });
    });

    it('parses root hash-router, history-mode, and deep-link URLs', () => {
        expect(parseGroupInviteLink('https://hoopslive.ch/#/groups/invite/token123456')).toEqual({
            token: 'token123456',
            url: 'https://hoopslive.ch/#/groups/invite/token123456',
            prefixText: ''
        });
        expect(parseGroupInviteLink('http://localhost:5173/groups/invite/localToken_99')).toEqual({
            token: 'localToken_99',
            url: 'http://localhost:5173/groups/invite/localToken_99',
            prefixText: ''
        });
        expect(parseGroupInviteLink('Join here vext://groups/invite/deepLinkToken9')).toEqual({
            token: 'deepLinkToken9',
            url: 'vext://groups/invite/deepLinkToken9',
            prefixText: 'Join here'
        });
    });

    it('returns null for normal text or invalid short tokens', () => {
        expect(parseGroupInviteLink('Salut ça va ?')).toBeNull();
        expect(parseGroupInviteLink('https://hoopslive.ch/vext/#/groups/invite/short')).toBeNull();
        expect(parseGroupInviteLink('')).toBeNull();
        expect(parseGroupInviteLink(null)).toBeNull();
    });
});

describe('groupInvite API helpers', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('fetches group invite details', async () => {
        const mockData = { token: 'tok_12345678', status: 'pending' };
        const getSpy = vi.spyOn(axios, 'get').mockResolvedValueOnce({ data: mockData } as any);

        const result = await fetchGroupInvite('tok_12345678');

        expect(getSpy).toHaveBeenCalledWith('/groups/invites/tok_12345678');
        expect(result).toEqual(mockData);
    });

    it('accepts a group invite', async () => {
        const mockData = { success: true, status: 'accepted', group: { id: 'g1', name: 'Squad' } };
        const postSpy = vi.spyOn(axios, 'post').mockResolvedValueOnce({ data: mockData } as any);

        const result = await acceptGroupInvite('tok/special');

        expect(postSpy).toHaveBeenCalledWith('/groups/invites/tok%2Fspecial/accept');
        expect(result).toEqual(mockData);
    });

    it('declines a group invite', async () => {
        const mockData = { success: true, status: 'declined' };
        const postSpy = vi.spyOn(axios, 'post').mockResolvedValueOnce({ data: mockData } as any);

        const result = await declineGroupInvite('tok_12345678');

        expect(postSpy).toHaveBeenCalledWith('/groups/invites/tok_12345678/decline');
        expect(result).toEqual(mockData);
    });
});

describe('fetchGroupInviteCached', () => {
    afterEach(() => {
        clearGroupInviteCache();
        vi.restoreAllMocks();
    });

    const details = {
        token: 'cacheToken123',
        status: 'pending' as const,
        canRespond: true,
        isInviter: false,
        group: { id: 'g1', name: 'Raid Team', memberCount: 2 },
        inviter: { id: 'u1', username: 'owner#0001' },
        expiresAt: '2026-12-24T00:00:00.000Z'
    };

    it('requests the same invitation only once while cached', async () => {
        const getSpy = vi.spyOn(axios, 'get').mockResolvedValue({ data: details });
        const [first, second] = await Promise.all([
            fetchGroupInviteCached('cacheToken123'),
            fetchGroupInviteCached('cacheToken123')
        ]);
        expect(first).toEqual(details);
        expect(second).toEqual(details);
        expect(getSpy).toHaveBeenCalledTimes(1);
    });

    it('returns the remembered state after the user answered', async () => {
        const getSpy = vi.spyOn(axios, 'get').mockResolvedValue({ data: details });
        rememberGroupInvite({ ...details, status: 'accepted', canRespond: false });
        const cached = await fetchGroupInviteCached('cacheToken123');
        expect(cached.status).toBe('accepted');
        expect(getSpy).not.toHaveBeenCalled();
    });

    it('retries after a failed request', async () => {
        const getSpy = vi
            .spyOn(axios, 'get')
            .mockRejectedValueOnce(new Error('network'))
            .mockResolvedValueOnce({ data: details });
        await expect(fetchGroupInviteCached('cacheToken123')).rejects.toThrow('network');
        await expect(fetchGroupInviteCached('cacheToken123')).resolves.toEqual(details);
        expect(getSpy).toHaveBeenCalledTimes(2);
    });
});
