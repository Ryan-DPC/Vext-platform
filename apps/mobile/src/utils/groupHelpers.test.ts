import { describe, expect, test } from 'bun:test';
import {
  formatTypingLabel,
  getInvitableFriends,
  parseGroupInviteLink,
  sortGroupMembers,
  updateMemberPresenceInGroups,
  upsertGroupInList
} from './groupHelpers';
import type { Friend, Group, GroupMember } from '../types/vext';

const labels = {
  typingOne: (name: string) => `${name} est en train d’écrire...`,
  typingTwo: (first: string, second: string) => `${first} et ${second} sont en train d’écrire...`,
  typingMany: (first: string, count: number) => `${first} et ${count} autres écrivent...`
};

describe('groupHelpers', () => {
  test('sortGroupMembers puts owner first, then online members, then offline alphabetically', () => {
    const members: GroupMember[] = [
      { id: 'u3', username: 'Zed#0003', status: 'offline', is_online: false },
      { id: 'u4', username: 'Amy#0004', status: 'offline', is_online: false },
      { id: 'u2', username: 'Bob#0002', status: 'in-game', is_online: true },
      { id: 'u1', username: 'Owner#0001', status: 'offline', is_online: false }
    ];
    expect(sortGroupMembers(members, 'u1').map((m) => m.id)).toEqual(['u1', 'u2', 'u4', 'u3']);
  });

  test('getInvitableFriends filters out friends who are already members', () => {
    const friends: Friend[] = [
      { id: 'u1', username: 'Owner#0001', status: 'online' },
      { id: 'u2', username: 'Bob#0002', status: 'online' },
      { id: 'u3', username: 'Charlie#0003', status: 'offline' }
    ];
    const members: GroupMember[] = [
      { id: 'u1', username: 'Owner#0001' },
      { id: 'u2', username: 'Bob#0002' }
    ];
    expect(getInvitableFriends(friends, members).map((f) => f.id)).toEqual(['u3']);
  });

  test('formatTypingLabel handles 0, 1, 2, and 3+ typing users using short names', () => {
    expect(formatTypingLabel([], labels)).toBeNull();
    expect(formatTypingLabel([{ userId: 'u2', username: 'Bob#0002' }], labels)).toBe(
      'Bob est en train d’écrire...'
    );
    expect(
      formatTypingLabel(
        [
          { userId: 'u2', username: 'Bob#0002' },
          { userId: 'u3', username: 'Charlie#0003' }
        ],
        labels
      )
    ).toBe('Bob et Charlie sont en train d’écrire...');
    expect(
      formatTypingLabel(
        [
          { userId: 'u2', username: 'Bob#0002' },
          { userId: 'u3', username: 'Charlie#0003' },
          { userId: 'u4', username: 'Dana#0004' }
        ],
        labels
      )
    ).toBe('Bob et 2 autres écrivent...');
  });

  test('upsertGroupInList replaces existing group or prepends new one', () => {
    const g1: Group = { id: 'g1', name: 'One', owner_id: 'u1', members: [] };
    const g2: Group = { id: 'g2', name: 'Two', owner_id: 'u1', members: [] };

    const added = upsertGroupInList([g1], g2);
    expect(added.map((g) => g.id)).toEqual(['g2', 'g1']);

    const updated = upsertGroupInList(added, { ...g1, name: 'One Updated' });
    expect(updated.find((g) => g.id === 'g1')?.name).toBe('One Updated');
    expect(updated).toHaveLength(2);
  });

  test('updateMemberPresenceInGroups updates status and game cleanly', () => {
    const groups: Group[] = [
      {
        id: 'g1',
        name: 'One',
        owner_id: 'u1',
        members: [{ id: 'u2', username: 'Bob#0002', status: 'offline', is_online: false, current_game: null }]
      },
      {
        id: 'g2',
        name: 'Two',
        owner_id: 'u1',
        members: [{ id: 'u1', username: 'Owner#0001', status: 'online', is_online: true }]
      }
    ];

    const playing = updateMemberPresenceInGroups(groups, 'u2', 'in-game', 'Valorant');
    expect(playing[0].members[0]).toMatchObject({
      status: 'in-game',
      is_online: true,
      current_game: 'Valorant'
    });
    expect(playing[1]).toBe(groups[1]);

    const offline = updateMemberPresenceInGroups(playing, 'u2', 'offline');
    expect(offline[0].members[0]).toMatchObject({
      status: 'offline',
      is_online: false,
      current_game: null
    });
  });

  test('parseGroupInviteLink extracts token and surrounding message text across link formats', () => {
    expect(
      parseGroupInviteLink(
        'Rejoins mon groupe "Raid Team" : https://hoopslive.ch/vext/#/groups/invite/token_AbCd1234'
      )
    ).toEqual({
      token: 'token_AbCd1234',
      url: 'https://hoopslive.ch/vext/#/groups/invite/token_AbCd1234',
      prefixText: 'Rejoins mon groupe "Raid Team" :'
    });

    expect(parseGroupInviteLink('vext://groups/invite/deepLinkToken9')).toEqual({
      token: 'deepLinkToken9',
      url: 'vext://groups/invite/deepLinkToken9',
      prefixText: ''
    });

    expect(parseGroupInviteLink('Just a normal DM message')).toBeNull();
    expect(parseGroupInviteLink('https://hoopslive.ch/vext/#/groups/invite/short')).toBeNull();
  });
});
