using Unity.Netcode;
using UnityEngine;

namespace Breachline.Game
{
    /// <summary>
    /// Host-side connection approval: an online room code is public, so the host refuses clients once the
    /// arena is full instead of letting anyone pile in and degrade the match for everyone.
    /// </summary>
    public static class HostConnectionGate
    {
        /// <summary>Largest format is 5v5; the host's own client counts as one of them, a dedicated server has none.</summary>
        public const int MaxClients = 10;
        /// <summary>A Breachline client sends no connection payload; anything large is refused before parsing.</summary>
        public const int MaxPayloadBytes = 1024;

        public const string RoomFullReason = "room full";
        public const string NotSignedInReason = "not signed in to Vext";
        public const string AlreadyConnectedReason = "this Vext account is already connected";
        /// <summary>Sent to the older connection when the same account joins again.</summary>
        public const string ReplacedReason = "this Vext account joined from another game";
        public const string CheckUnavailableReason = "Vext account check unavailable";

        /// <summary>
        /// Part of the Netcode config hash. Raise it when network variables or RPCs change, so that an outdated
        /// game is refused at once instead of misreading the messages.
        /// </summary>
        public const ushort ProtocolVersion = 2;

        public static int Refused { get; private set; }

        /// <summary>
        /// Turns approval on. The flag is part of the Netcode config hash, so clients must call this before
        /// StartClient too: otherwise the host drops them with "possible NetworkConfig mismatch".
        /// </summary>
        public static void EnableApproval(NetworkManager networkManager)
        {
            if (networkManager == null) return;
            networkManager.NetworkConfig.ConnectionApproval = true;
            networkManager.NetworkConfig.ProtocolVersion = ProtocolVersion;
        }

        /// <summary>Enables approval on the network manager. Call before StartHost or StartServer.</summary>
        public static void Install(NetworkManager networkManager, int maxClients = MaxClients)
        {
            if (networkManager == null) return;
            EnableApproval(networkManager);
            networkManager.ConnectionApprovalCallback = (request, response) =>
            {
                int connected = networkManager.ConnectedClientsIds.Count;
                bool isHostClient = request.ClientNetworkId == NetworkManager.ServerClientId;
                string reason = Evaluate(isHostClient, connected, request.Payload?.Length ?? 0, maxClients);
                Answer(request.ClientNetworkId, response, reason);
            };
        }

        /// <summary>Completes an approval: null accepts, an empty reason drops a client that already left.</summary>
        public static void Answer(ulong clientId, NetworkManager.ConnectionApprovalResponse response, string reason)
        {
            response.Approved = reason == null;
            response.CreatePlayerObject = reason == null;
            response.Reason = reason ?? string.Empty;
            response.Pending = false;
            if (string.IsNullOrEmpty(reason)) return;
            Refused++;
            Debug.LogWarning($"[Host] Connection {clientId} refused: {reason}");
        }

        /// <summary>Returns why a connection is refused, or null when it is accepted.</summary>
        public static string Evaluate(bool isHostClient, int connectedClients, int payloadBytes, int maxClients = MaxClients)
        {
            if (isHostClient) return null;
            if (payloadBytes > MaxPayloadBytes) return "invalid payload";
            if (connectedClients >= maxClients) return RoomFullReason;
            return null;
        }
    }
}
