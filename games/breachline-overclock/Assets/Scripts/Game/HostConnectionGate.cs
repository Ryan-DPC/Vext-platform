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
        /// <summary>Largest format is 5v5; the host's own client counts as one of them.</summary>
        public const int MaxClients = 10;
        /// <summary>A Breachline client sends no connection payload; anything large is refused before parsing.</summary>
        public const int MaxPayloadBytes = 1024;

        public static int Refused { get; private set; }

        /// <summary>Enables approval on the network manager. Call before StartHost or StartServer.</summary>
        public static void Install(NetworkManager networkManager)
        {
            if (networkManager == null) return;
            networkManager.NetworkConfig.ConnectionApproval = true;
            networkManager.ConnectionApprovalCallback = (request, response) =>
            {
                int connected = networkManager.ConnectedClientsIds.Count;
                bool isHostClient = request.ClientNetworkId == NetworkManager.ServerClientId;
                string reason = Evaluate(isHostClient, connected, request.Payload?.Length ?? 0);

                response.Approved = reason == null;
                response.CreatePlayerObject = reason == null;
                response.Reason = reason ?? string.Empty;
                response.Pending = false;
                if (reason != null)
                {
                    Refused++;
                    Debug.LogWarning($"[Host] Connection {request.ClientNetworkId} refused: {reason}");
                }
            };
        }

        /// <summary>Returns why a connection is refused, or null when it is accepted.</summary>
        public static string Evaluate(bool isHostClient, int connectedClients, int payloadBytes)
        {
            if (isHostClient) return null;
            if (payloadBytes > MaxPayloadBytes) return "invalid payload";
            if (connectedClients >= MaxClients) return "room full";
            return null;
        }
    }
}
