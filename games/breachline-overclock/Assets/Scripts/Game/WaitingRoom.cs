namespace Breachline.Game
{
    /// <summary>Rules of the dedicated server waiting room. Pure logic.</summary>
    public static class WaitingRoom
    {
        public const int MinPlayers = 2;
        /// <summary>Time to read the final score before everyone goes back to the waiting room.</summary>
        public const float RematchDelaySeconds = 15f;

        /// <summary>The match starts when the format is full, or earlier when everyone present is ready.</summary>
        public static bool ShouldStart(int players, int ready, int playersPerTeam) =>
            players >= playersPerTeam * 2 || (players >= MinPlayers && ready >= players);

        /// <summary>Players to move from the larger team so that both sizes differ by one at most.</summary>
        public static int PlayersToMove(int teamA, int teamB) => System.Math.Abs(teamA - teamB) / 2;
    }
}
