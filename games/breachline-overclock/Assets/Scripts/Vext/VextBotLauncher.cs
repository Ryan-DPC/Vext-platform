using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.Networking;
using Debug = UnityEngine.Debug;

namespace Breachline.Vext
{
    /// <summary>
    /// Lance des bots locaux (une 2e instance du jeu, sans fenêtre, avec --vext-bot)
    /// pour simuler un ami qui rejoint la partie, ou une partie qu'on rejoint.
    /// Met aussi à jour la présence Vext du compte bot (« En jeu ») tant qu'il tourne.
    /// </summary>
    public static class VextBotLauncher
    {
        private static readonly List<Process> Bots = new List<Process>();
        private static bool _heartbeatRunning;

        public static int RunningCount
        {
            get
            {
                Bots.RemoveAll(p => p == null || p.HasExited);
                return Bots.Count;
            }
        }

        public static bool SpawnJoiningBot(string hostAddress) => Spawn($"--bot-join {hostAddress}");

        public static bool SpawnHostBot() => Spawn("--bot-host");

        private static bool Spawn(string botArgs)
        {
            try
            {
                string exe = Process.GetCurrentProcess().MainModule?.FileName;
                if (string.IsNullOrEmpty(exe) || Application.isEditor)
                {
                    Debug.LogWarning("[Bot] Lancement de bot disponible uniquement dans le jeu buildé.");
                    return false;
                }
                int n = RunningCount + 1;
                string log = Path.Combine(Application.persistentDataPath, $"bot-{n}.log");
                var psi = new ProcessStartInfo(exe,
                    $"{botArgs} --port {VextBridge.Config.Port} --vext-username \"VextBot\" -batchmode -nographics -logFile \"{log}\"")
                {
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WorkingDirectory = Path.GetDirectoryName(exe) ?? string.Empty
                };
                // Le bot ne doit pas réutiliser la session Vext du joueur
                psi.EnvironmentVariables.Remove("VEXT_TOKEN");
                psi.EnvironmentVariables.Remove("VEXT_USER");
                psi.EnvironmentVariables.Remove("VEXT_IPC_PORT");

                var proc = Process.Start(psi);
                if (proc == null) return false;
                Bots.Add(proc);
                Debug.Log($"[Bot] Bot lancé ({botArgs}), pid {proc.Id}");
                _ = UpdateBotPresenceAsync(true);
                if (!_heartbeatRunning) _ = HeartbeatAsync();
                return true;
            }
            catch (Exception e)
            {
                Debug.LogWarning($"[Bot] Impossible de lancer le bot : {e.Message}");
                return false;
            }
        }

        public static void StopAll()
        {
            foreach (var p in Bots)
            {
                try { if (p != null && !p.HasExited) p.Kill(); } catch { }
            }
            Bots.Clear();
            _ = UpdateBotPresenceAsync(false);
        }

        // Tant qu'un bot tourne, on rafraîchit sa présence ; quand il s'arrête, il repasse « En ligne ».
        private static async Task HeartbeatAsync()
        {
            _heartbeatRunning = true;
            try
            {
                while (RunningCount > 0)
                {
                    await Task.Delay(45000);
                    if (RunningCount > 0) await UpdateBotPresenceAsync(true);
                }
                await UpdateBotPresenceAsync(false);
            }
            finally
            {
                _heartbeatRunning = false;
            }
        }

        /// <summary>POST /api/bots/presence avec le jeton du joueur (le bot doit être son ami).</summary>
        private static async Task UpdateBotPresenceAsync(bool inGame)
        {
            var cfg = VextBridge.Config;
            if (!cfg.HasAuth || cfg.IsBot) return;
            string json = inGame
                ? "{\"status\":\"in-game\",\"gameName\":\"Breachline: Overclock\",\"details\":\"Partie avec toi\"}"
                : "{\"status\":\"online\"}";
            try
            {
                using var req = new UnityWebRequest($"{cfg.ApiBaseUrl}/api/bots/presence", "POST");
                req.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(json));
                req.downloadHandler = new DownloadHandlerBuffer();
                req.SetRequestHeader("Content-Type", "application/json");
                req.SetRequestHeader("Authorization", $"Bearer {cfg.AuthToken}");
                var op = req.SendWebRequest();
                while (!op.isDone) await Task.Yield();
                await VextBridge.FetchSocialAsync();
            }
            catch { }
        }
    }
}
