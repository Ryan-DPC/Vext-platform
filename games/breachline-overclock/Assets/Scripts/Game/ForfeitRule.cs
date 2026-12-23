namespace Breachline.Game
{
    /// <summary>Dedicated server: a team that stays empty during a match loses it. Pure logic.</summary>
    public sealed class ForfeitRule
    {
        /// <summary>Time left to a team without any player to come back.</summary>
        public const float GraceSeconds = 60f;
        /// <summary>
        /// When the server empties, the team that left first loses only if it left this long before the other:
        /// a network outage that drops everyone at once has no loser.
        /// </summary>
        public const float MinLeadSeconds = 5f;

        private int _emptyTeam = -1;
        private float _emptySince;

        public void Reset() => _emptyTeam = -1;

        /// <summary>Returns the team that forfeits now, or -1.</summary>
        public int Update(int team0, int team1, float now)
        {
            if (team0 == 0 && team1 == 0)
                return _emptyTeam >= 0 && now - _emptySince >= MinLeadSeconds ? _emptyTeam : -1;
            int empty = team0 == 0 ? 0 : team1 == 0 ? 1 : -1;
            if (empty != _emptyTeam)
            {
                _emptyTeam = empty;
                _emptySince = now;
            }
            return empty >= 0 && now - _emptySince >= GraceSeconds ? empty : -1;
        }
    }
}
