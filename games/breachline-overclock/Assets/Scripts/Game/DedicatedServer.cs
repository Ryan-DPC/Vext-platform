using System.Collections;
using Breachline.Vext;
using Unity.Netcode;
using Unity.Netcode.Transports.UTP;
using UnityEngine;

namespace Breachline.Game
{
    /// <summary>
    /// Headless match server without a local player:
    /// Breachline --server [--port 7777] [--format 3|4|5] [--empty-minutes 5] [--public-address ip:port] -batchmode -nographics
    /// The key that checks Vext accounts comes from the BREACHLINE_SERVER_KEY environment variable, never from the
    /// command line (visible to every local user); --allow-guests runs without it, for local tests.
    /// One process runs one match at a time, with a waiting room before each, and quits once nobody has been connected for the configured time.
    /// </summary>
    public class DedicatedServer : MonoBehaviour
    {
        /// <summary>
        /// Uncapped, a headless process uses a full CPU core. Messages wait for the next frame: 60 instead of 30 shows
        /// the other players about 30 ms earlier. The network tick rate stays at 30, so older clients can still join.
        /// </summary>
        public const int FrameRate = 60;

        /// <summary>Vext forgets a server 15 s after its last announcement.</summary>
        public const float AnnounceSeconds = 5f;

        private long _lastAnnounceStatus = -1;

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        private static void Boot()
        {
            if (!VextBridge.Config.IsServer) return;
            QualitySettings.vSyncCount = 0;
            Application.targetFrameRate = FrameRate;
            var go = new GameObject("DedicatedServer");
            DontDestroyOnLoad(go);
            go.AddComponent<DedicatedServer>();
        }

        private IEnumerator Start()
        {
            yield return null;
            var config = VextBridge.Config;
            var nm = NetworkManager.Singleton;
            var transport = nm != null ? nm.GetComponent<UnityTransport>() : null;
            if (transport == null)
            {
                Fail("no network manager in the scene");
                yield break;
            }

            transport.SetConnectionData("0.0.0.0", config.Port, "0.0.0.0");
            MatchManager2v2.ServerFormat = config.ServerFormat;
            if (config.AllowGuests)
            {
                Debug.LogWarning("[Server] Guests allowed: Vext accounts are not checked");
                HostConnectionGate.Install(nm, config.ServerFormat * 2);
            }
            else
            {
                string key = System.Environment.GetEnvironmentVariable("BREACHLINE_SERVER_KEY");
                if (string.IsNullOrEmpty(key))
                {
                    Fail("BREACHLINE_SERVER_KEY is not set (use --allow-guests for a local test)");
                    yield break;
                }
                if (string.IsNullOrEmpty(config.PublicAddress))
                    Debug.LogWarning("[Server] No --public-address: tickets issued for another server are accepted");
                else
                    StartCoroutine(AnnounceRoutine(nm, key));
                VextAccountGate.Install(nm, key, config.PublicAddress, config.ServerFormat * 2);
            }
            if (!nm.StartServer())
            {
                Fail($"could not listen on UDP port {config.Port}");
                yield break;
            }
            Debug.Log($"[Server] Listening on UDP port {config.Port}, format {config.ServerFormat}v{config.ServerFormat}, quits after {config.ServerEmptyMinutes} min without players");

            float emptySince = Time.realtimeSinceStartup;
            int lastCount = 0;
            while (nm.IsListening)
            {
                yield return new WaitForSecondsRealtime(1f);
                int players = nm.IsListening ? nm.ConnectedClientsIds.Count : 0;
                if (players != lastCount) Debug.Log($"[Server] Players connected: {players}");
                lastCount = players;
                if (players > 0) emptySince = Time.realtimeSinceStartup;
                else if (Time.realtimeSinceStartup - emptySince >= config.ServerEmptyMinutes * 60f)
                {
                    Debug.Log("[Server] No players left, shutting down.");
                    nm.Shutdown();
                    Application.Quit(0);
                    yield break;
                }
            }
            Fail("the network stopped unexpectedly");
        }

        /// <summary>Lists this server in Vext while it runs, so that players join it without typing its address.</summary>
        private IEnumerator AnnounceRoutine(NetworkManager nm, string key)
        {
            var config = VextBridge.Config;
            while (true)
            {
                if (nm.IsListening)
                {
                    var match = MatchManager2v2.Instance;
                    var request = VextBridge.AnnounceServerAsync(key, new OnlineServerInfo
                    {
                        address = config.PublicAddress,
                        players = nm.ConnectedClientsIds.Count,
                        maxPlayers = config.ServerFormat * 2,
                        inMatch = match != null && match.IsSpawned && !match.InWaitingRoom,
                        protocolVersion = HostConnectionGate.ProtocolVersion
                    });
                    while (!request.IsCompleted) yield return null;
                    long status = request.IsFaulted ? 0 : request.Result;
                    if (status != _lastAnnounceStatus) Debug.Log(status == 200 ? "[Server] Listed in Vext" : $"[Server] Not listed in Vext: HTTP {status}");
                    _lastAnnounceStatus = status;
                }
                yield return new WaitForSecondsRealtime(nm.IsListening ? AnnounceSeconds : 0.5f);
            }
        }

        private static void Fail(string reason)
        {
            Debug.LogError($"[Server] {reason}");
            Application.Quit(1);
        }
    }
}
