using System.Collections.Generic;

namespace Breachline.Game
{
    /// <summary>What a player owns. Weapon indexes are catalog indexes, -1 for none.</summary>
    public struct PlayerLoadout
    {
        public int Credits;
        public int Primary;
        public int Secondary;
        public int Utilities;
        public int Gear;

        public static PlayerLoadout Empty(int credits) => new PlayerLoadout { Credits = credits, Primary = -1, Secondary = -1 };
    }

    /// <summary>
    /// Verified players who left the match being played, so that coming back restores their team and their money.
    /// Keyed by Vext account: the network id changes with every connection. Pure logic.
    /// </summary>
    public sealed class ReturningPlayers
    {
        private readonly Dictionary<string, (int team, PlayerLoadout loadout)> _left = new Dictionary<string, (int, PlayerLoadout)>();

        public void Clear() => _left.Clear();

        /// <summary>
        /// Leaving while the round is being played loses the equipment, as dying does: otherwise quitting would be a
        /// way to save a weapon from a lost fight.
        /// </summary>
        public void Save(string userId, int team, PlayerLoadout loadout, bool duringFight)
        {
            if (string.IsNullOrEmpty(userId)) return;
            _left[userId] = (team, duringFight ? PlayerLoadout.Empty(loadout.Credits) : loadout);
        }

        /// <summary>Halftime: everyone restarts with the same money, absent players included.</summary>
        public void ResetEconomy(int credits)
        {
            foreach (string userId in new List<string>(_left.Keys)) _left[userId] = (_left[userId].team, PlayerLoadout.Empty(credits));
        }

        public bool TryTake(string userId, out int team, out PlayerLoadout loadout)
        {
            team = 0;
            loadout = default;
            if (string.IsNullOrEmpty(userId) || !_left.TryGetValue(userId, out var saved)) return false;
            _left.Remove(userId);
            team = saved.team;
            loadout = saved.loadout;
            return true;
        }

        /// <summary>A returning player keeps the same team while it has room; the others fill the smaller one.</summary>
        public static int ChooseTeam(int previousTeam, int team0, int team1, int playersPerTeam)
        {
            if (previousTeam == 0 && team0 < playersPerTeam) return 0;
            if (previousTeam == 1 && team1 < playersPerTeam) return 1;
            return team0 <= team1 ? 0 : 1;
        }
    }
}
