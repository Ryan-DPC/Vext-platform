using System;
using Breachline.Game;
using UnityEngine;

namespace Breachline.Vext
{
    /// <summary>Dedicated server as listed by the Vext API.</summary>
    [Serializable]
    public class OnlineServerInfo
    {
        public string address;
        public int players;
        public int maxPlayers;
        public bool inMatch;
        public int protocolVersion;
    }

    public enum OnlineProblem
    {
        None,
        /// <summary>The Vext API does not answer.</summary>
        VextUnreachable,
        /// <summary>No dedicated server is running: stopped, or restarting for a few seconds.</summary>
        NoServer,
        /// <summary>The server runs another version of the game.</summary>
        OtherVersion,
        ServerFull,
        /// <summary>Listed, but the connection does not go through.</summary>
        ServerUnreachable,
        AccountCheckUnavailable,
        SessionExpired
    }

    /// <summary>"Play online": picks the server and says what went wrong. Pure logic, the menu runs the attempts.</summary>
    public static class OnlinePlay
    {
        /// <summary>Stops retrying after this time: a menu left open must not call the API all night.</summary>
        public const float GiveUpAfterSeconds = 600f;

        [Serializable]
        private class ServerList { public OnlineServerInfo[] servers; }

        /// <summary>Servers of the API answer, best first; null when it cannot be read.</summary>
        public static OnlineServerInfo[] Parse(string json)
        {
            if (string.IsNullOrWhiteSpace(json)) return null;
            try { return JsonUtility.FromJson<ServerList>(json)?.servers; }
            catch (ArgumentException) { return null; }
        }

        /// <summary>
        /// First server of this version. A full one is still returned: a player whose game crashed keeps a place
        /// there, and only the server knows it.
        /// </summary>
        public static OnlineProblem Choose(OnlineServerInfo[] servers, int protocolVersion, out NetworkEndpoint endpoint)
        {
            endpoint = default;
            if (servers == null) return OnlineProblem.VextUnreachable;
            bool otherVersion = false;
            foreach (var server in servers)
            {
                if (server == null || !NetworkEndpoint.TryParse(server.address, NetworkEndpoint.DefaultPort, out NetworkEndpoint found)) continue;
                if (server.protocolVersion != protocolVersion) { otherVersion = true; continue; }
                endpoint = found;
                return OnlineProblem.None;
            }
            return otherVersion ? OnlineProblem.OtherVersion : OnlineProblem.NoServer;
        }

        /// <summary>Problem behind a failed connection; null when the server gave a final answer (see the menu's refusal messages).</summary>
        public static OnlineProblem? FromRefusal(string reason)
        {
            switch (reason)
            {
                case null:
                case "": return OnlineProblem.ServerUnreachable;
                case HostConnectionGate.RoomFullReason: return OnlineProblem.ServerFull;
                case HostConnectionGate.CheckUnavailableReason: return OnlineProblem.AccountCheckUnavailable;
                case HostConnectionGate.NotSignedInReason:
                case HostConnectionGate.AlreadyConnectedReason:
                case HostConnectionGate.ReplacedReason: return null;
                default: return OnlineProblem.ServerUnreachable; // transport messages such as a timeout
            }
        }

        public static bool CanRetry(OnlineProblem problem) =>
            problem != OnlineProblem.OtherVersion && problem != OnlineProblem.SessionExpired;

        /// <summary>Seconds before the next attempt; a restarting server is back within seconds, a full one is not.</summary>
        public static int RetryDelay(OnlineProblem problem, int attempt) =>
            problem == OnlineProblem.ServerFull ? 10 : Mathf.Clamp(2 + attempt, 3, 10);

        public static string Message(OnlineProblem problem)
        {
            switch (problem)
            {
                case OnlineProblem.VextUnreachable: return "Vext ne répond pas. Vérifiez votre connexion Internet.";
                case OnlineProblem.NoServer: return "Le serveur officiel redémarre ou est arrêté.";
                case OnlineProblem.OtherVersion: return "Version différente du serveur : mettez Breachline à jour dans Vext.";
                case OnlineProblem.ServerFull: return "Le serveur officiel est complet.";
                case OnlineProblem.ServerUnreachable: return "Le serveur officiel ne répond pas.";
                case OnlineProblem.AccountCheckUnavailable: return "Vérification du compte Vext impossible pour le moment.";
                case OnlineProblem.SessionExpired: return "Session Vext expirée : relancez le jeu depuis Vext.";
                default: return string.Empty;
            }
        }
    }
}
