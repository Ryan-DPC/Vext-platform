using System;
using System.IO;
using System.Text;
using Breachline.Game;
using Breachline.Player;
using Breachline.Vext;
using UnityEngine;

namespace Breachline.Testing
{
    /// <summary>
    /// Local tests with headless joining bots (--bot-join): logs the match as this client sees it, and lets a script
    /// drive the bot through the file named by BREACHLINE_BOT_CONTROL: "leave" (cleanly), "join", or "wait" (never ready).
    /// </summary>
    public static class BotDiagnostics
    {
        private static string _lastState;

        public static bool ShouldBeAway() => ReadOrder() == "leave";
        public static bool ShouldNotBeReady() => ReadOrder() == "wait";

        private static string ReadOrder()
        {
            string path = Environment.GetEnvironmentVariable("BREACHLINE_BOT_CONTROL");
            if (!VextBridge.Config.IsBot || string.IsNullOrEmpty(path)) return null;
            try
            {
                return File.Exists(path) ? File.ReadAllText(path).Trim() : null;
            }
            catch (IOException)
            {
                return null; // being written by the script: read again next second
            }
        }

        /// <summary>Logs the state of every player when it changes.</summary>
        public static void LogMatch()
        {
            var match = MatchManager2v2.Instance;
            if (!VextBridge.Config.IsBot || match == null || !match.IsSpawned) return;
            var state = new StringBuilder();
            state.Append($"round {match.CurrentRound.Value} {match.Phase.Value}{(match.BuyPhaseActive ? " buy" : string.Empty)} {match.Team0Score.Value}-{match.Team1Score.Value}");
            foreach (var player in NetworkPlayerController2D.AllPlayers)
            {
                if (player == null) continue;
                var weapon = player.Weapon;
                string me = player == NetworkPlayerController2D.Local ? "*" : string.Empty;
                string body = player.GetComponent<Collider2D>().enabled ? string.Empty : " no-collider";
                state.Append($" | {player.PlayerName.Value}{me} team{player.TeamId.Value} {(player.IsAlive.Value ? "alive" : "dead")}{body} {weapon.Credits.Value}g weapon{weapon.PrimaryIndex.Value}");
            }
            string text = state.ToString();
            if (text == _lastState) return;
            _lastState = text;
            Debug.Log($"[Bot] Match: {text}");
        }
    }
}
