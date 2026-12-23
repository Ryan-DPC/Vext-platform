using System;
using System.Text;
using System.Threading.Tasks;
using Breachline.Vext;
using Unity.Netcode;
using UnityEngine;

namespace Breachline.Game
{
    /// <summary>
    /// Dedicated server: every player must present a join ticket issued by Vext to a signed-in account.
    /// The server redeems it with its own key, so it never sees the player's token and the name shown in
    /// the match is the one of the account.
    /// </summary>
    public static class VextAccountGate
    {
        /// <summary>Checks running at once: a flood of connections must not become a flood of API calls.</summary>
        public const int MaxConcurrentChecks = 16;
        public const int TicketLength = 43;

        private static readonly AccountRoster Roster = new AccountRoster();
        private static int _checks;
        private static bool _active;

        /// <summary>Call before StartServer. publicAddress ("ip:port") may be empty: tickets are then accepted whatever server they name.</summary>
        public static void Install(NetworkManager networkManager, string serverKey, string publicAddress, int maxClients)
        {
            HostConnectionGate.EnableApproval(networkManager);
            Roster.Clear();
            _checks = 0;
            _active = true;
            networkManager.OnClientDisconnectCallback += Roster.Remove;
            networkManager.ConnectionApprovalCallback = (request, response) =>
            {
                ulong clientId = request.ClientNetworkId;
                Roster.Prune(networkManager.ConnectedClients.ContainsKey, Time.realtimeSinceStartupAsDouble);
                // The number of players is checked once the account is known: on a full server, a player whose game
                // crashed still holds a place and must be able to take it back.
                string reason = HostConnectionGate.Evaluate(false, 0, request.Payload?.Length ?? 0, maxClients);
                string ticket = ReadTicket(request.Payload);
                if (reason == null && ticket == null) reason = HostConnectionGate.NotSignedInReason;
                if (reason == null && _checks >= MaxConcurrentChecks) reason = HostConnectionGate.CheckUnavailableReason;
                if (reason != null)
                {
                    HostConnectionGate.Answer(clientId, response, reason);
                    return;
                }
                response.Pending = true;
                _ = CheckAsync(networkManager, clientId, response, ticket, serverKey, publicAddress, maxClients);
            };
        }

        /// <summary>Name of the verified account behind a client; false on a player's host or for a guest.</summary>
        public static bool TryGetUsername(ulong clientId, out string username)
        {
            username = null;
            return _active && Roster.TryGetUsername(clientId, out username);
        }

        /// <summary>Vext id of the verified account behind a client; false on a player's host or for a guest.</summary>
        public static bool TryGetUserId(ulong clientId, out string userId)
        {
            userId = null;
            return _active && Roster.TryGetUserId(clientId, out userId);
        }

        /// <summary>Returns the ticket of a connection payload, or null when it does not look like one.</summary>
        public static string ReadTicket(byte[] payload)
        {
            if (payload == null || payload.Length != TicketLength) return null;
            foreach (byte b in payload)
            {
                bool valid = (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9') || b == '-' || b == '_';
                if (!valid) return null;
            }
            return Encoding.ASCII.GetString(payload);
        }

        /// <summary>A ticket issued for another server was probably captured by it: refuse it.</summary>
        public static bool IsForThisServer(string ticketServer, string publicAddress) =>
            string.IsNullOrEmpty(publicAddress) || string.Equals(ticketServer, publicAddress, StringComparison.Ordinal);

        /// <summary>
        /// The server notices a crashed game only after the transport timeout (30 s). The ticket proves that the
        /// newcomer is the same player, so the older connection gives way at once.
        /// </summary>
        private static void ReplaceOlderConnection(NetworkManager networkManager, string userId, string username)
        {
            if (!Roster.TryFindClient(userId, out ulong older)) return;
            Debug.Log($"[Server] Client {older} replaced: {username} joined again");
            networkManager.DisconnectClient(older, HostConnectionGate.ReplacedReason);
            Roster.Remove(older);
        }

        private static async Task CheckAsync(NetworkManager networkManager, ulong clientId,
            NetworkManager.ConnectionApprovalResponse response, string ticket, string serverKey, string publicAddress, int maxClients)
        {
            string reason = HostConnectionGate.CheckUnavailableReason;
            _checks++;
            try
            {
                var (status, account) = await VextBridge.RedeemJoinTicketAsync(serverKey, ticket);
                if (networkManager == null || !networkManager.IsListening) return;
                if (!networkManager.PendingClients.ContainsKey(clientId))
                {
                    // Left while its account was being checked: approving it now would create a ghost player.
                    reason = string.Empty;
                }
                else if (status == VextBridge.TicketStatus.Valid && IsForThisServer(account.server, publicAddress))
                {
                    ReplaceOlderConnection(networkManager, account.userId, account.username);
                    reason = Roster.Admit(clientId, account.userId, account.username, maxClients, Time.realtimeSinceStartupAsDouble);
                    if (reason == null) Debug.Log($"[Server] Client {clientId} is Vext user {account.username}");
                }
                else if (status != VextBridge.TicketStatus.Unavailable)
                {
                    reason = HostConnectionGate.NotSignedInReason;
                }
            }
            catch (Exception e)
            {
                Debug.LogWarning($"[Server] Account check failed: {e.GetType().Name}");
            }
            finally
            {
                _checks--;
                HostConnectionGate.Answer(clientId, response, reason);
            }
        }
    }
}
