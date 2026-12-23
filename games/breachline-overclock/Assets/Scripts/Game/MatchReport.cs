using System;
using System.Collections.Generic;
using System.Text;

namespace Breachline.Game
{
    /// <summary>Verified players of the match being played on a dedicated server, for its results. Pure logic.</summary>
    public sealed class MatchReport
    {
        private readonly Dictionary<string, int> _teams = new Dictionary<string, int>();
        private string _matchId;

        /// <summary>Starts a new match; its random id lets the backend ignore repeated reports.</summary>
        public void Begin()
        {
            _teams.Clear();
            _matchId = Guid.NewGuid().ToString("N");
        }

        public void Cancel() => _matchId = null;

        /// <summary>Adds a player, or moves one who came back in the other team. Ignored between two matches.</summary>
        public void Add(string userId, int team)
        {
            if (_matchId != null && !string.IsNullOrEmpty(userId)) _teams[userId] = team;
        }

        /// <summary>Ends the match and returns the body to send, or null when there is nothing to report.</summary>
        public string Finish(int team0Score, int team1Score)
        {
            if (_matchId == null || _teams.Count == 0) return null;
            var json = new StringBuilder();
            json.Append($"{{\"matchId\":\"{_matchId}\",\"team0Score\":{team0Score},\"team1Score\":{team1Score},\"players\":[");
            string separator = string.Empty;
            foreach (var player in _teams)
            {
                json.Append($"{separator}{{\"userId\":\"{player.Key}\",\"team\":{player.Value}}}");
                separator = ",";
            }
            _matchId = null;
            return json.Append("]}").ToString();
        }
    }
}
