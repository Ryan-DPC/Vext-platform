import { describe, expect, test } from 'bun:test';
import { ConnectionRegistry } from './connectionRegistry';

describe('ConnectionRegistry', () => {
    test('reports the first connection of a user only once', () => {
        const registry = new ConnectionRegistry();
        expect(registry.add('u1', 'launcher')).toBe(true);
        expect(registry.add('u1', 'mobile')).toBe(false);
        expect(registry.add('u2', 'launcher')).toBe(true);
        expect(registry.count('u1')).toBe(2);
    });

    test('returns the remaining connections and empties on the last close', () => {
        const registry = new ConnectionRegistry();
        registry.add('u1', 'launcher');
        registry.add('u1', 'mobile');
        expect(registry.remove('u1', 'launcher')).toEqual(['mobile']);
        expect(registry.remove('u1', 'mobile')).toEqual([]);
        expect(registry.count('u1')).toBe(0);
        expect(registry.add('u1', 'mobile')).toBe(true);
    });

    test('ignores unknown users and connections', () => {
        const registry = new ConnectionRegistry();
        expect(registry.remove('ghost', 'x')).toEqual([]);
        registry.add('u1', 'a');
        expect(registry.remove('u1', 'unknown')).toEqual(['a']);
    });
});
