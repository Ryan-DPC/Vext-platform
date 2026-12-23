using System;
using System.Collections.Generic;

namespace Breachline.Game
{
    /// <summary>Verified Vext accounts currently on a dedicated server, one connection per account. Pure logic.</summary>
    public sealed class AccountRoster
    {
        /// <summary>An admitted client that is still not connected after this time has left in between.</summary>
        public const double AdmissionGraceSeconds = 10d;

        private readonly struct Entry
        {
            public readonly string UserId;
            public readonly string Username;
            public readonly double AdmittedAt;

            public Entry(string userId, string username, double admittedAt)
            {
                UserId = userId;
                Username = username;
                AdmittedAt = admittedAt;
            }
        }

        private readonly Dictionary<ulong, Entry> _entries = new Dictionary<ulong, Entry>();

        public int Count => _entries.Count;

        public void Clear() => _entries.Clear();

        public void Remove(ulong clientId) => _entries.Remove(clientId);

        /// <summary>Drops clients that left between their admission and the end of their connection.</summary>
        public void Prune(Func<ulong, bool> isConnected, double now)
        {
            var gone = new List<ulong>();
            foreach (var pair in _entries)
                if (now - pair.Value.AdmittedAt > AdmissionGraceSeconds && !isConnected(pair.Key)) gone.Add(pair.Key);
            foreach (ulong clientId in gone) _entries.Remove(clientId);
        }

        /// <summary>Connection already used by this account, if any.</summary>
        public bool TryFindClient(string userId, out ulong clientId)
        {
            foreach (var pair in _entries)
            {
                if (pair.Value.UserId != userId) continue;
                clientId = pair.Key;
                return true;
            }
            clientId = 0;
            return false;
        }

        /// <summary>Admits a verified player, or returns why it is refused.</summary>
        public string Admit(ulong clientId, string userId, string username, int maxClients, double now)
        {
            if (string.IsNullOrEmpty(userId)) return HostConnectionGate.NotSignedInReason;
            foreach (var entry in _entries.Values)
                if (entry.UserId == userId) return HostConnectionGate.AlreadyConnectedReason;
            if (_entries.Count >= maxClients) return HostConnectionGate.RoomFullReason;
            _entries[clientId] = new Entry(userId, username, now);
            return null;
        }

        public bool TryGetUserId(ulong clientId, out string userId)
        {
            bool found = _entries.TryGetValue(clientId, out Entry entry);
            userId = found ? entry.UserId : null;
            return found;
        }

        public bool TryGetUsername(ulong clientId, out string username)
        {
            bool found = _entries.TryGetValue(clientId, out Entry entry);
            username = found ? entry.Username : null;
            return found;
        }
    }
}
