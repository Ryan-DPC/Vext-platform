using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Text;
using Breachline.Game;
using Breachline.Player;
using Breachline.UI;
using Breachline.Vext;
using Unity.Netcode;
using UnityEngine;

namespace Breachline.Testing
{
    /// <summary>
    /// Auto-test visuel : lancé avec « --autotest &lt;dossier&gt; », le jeu héberge une partie contre un bot,
    /// le joueur local est piloté automatiquement, et des captures d'écran + un rapport sont écrits
    /// dans le dossier (menu, début de manche, combat, draft, fin). Puis le jeu se ferme.
    /// </summary>
    public class AutoTestRunner : MonoBehaviour
    {
        private string _dir;
        private readonly StringBuilder _report = new StringBuilder();
        private readonly List<string> _errors = new List<string>();
        private int _shot;
        private float _t0;
        private int _frames;
        private float _fpsMin = float.MaxValue;
        private float _fpsAccum;
        private int _fpsSamples;

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        private static void Boot()
        {
            if (string.IsNullOrEmpty(VextBridge.Config.AutoTestDir)) return;
            var go = new GameObject("AutoTestRunner");
            DontDestroyOnLoad(go);
            go.AddComponent<AutoTestRunner>();
        }

        private void Awake()
        {
            _dir = VextBridge.Config.AutoTestDir;
            Directory.CreateDirectory(_dir);
            foreach (var f in Directory.GetFiles(_dir, "*.png")) File.Delete(f);
            Application.logMessageReceived += OnLog;
            _t0 = Time.realtimeSinceStartup;
            Log($"Auto-test démarré — écran {Screen.width}x{Screen.height}, {SystemInfo.graphicsDeviceName}");
        }

        private void OnDestroy() => Application.logMessageReceived -= OnLog;

        private void OnLog(string msg, string stack, LogType type)
        {
            if (type == LogType.Exception || type == LogType.Error)
            {
                _errors.Add($"{type}: {msg}\n{stack}");
            }
            else if (msg.StartsWith("[Match]"))
            {
                Log(msg);
            }
        }

        private void Log(string line)
        {
            _report.AppendLine($"[{Time.realtimeSinceStartup - _t0,6:0.0}s] {line}");
        }

        private void Update()
        {
            _frames++;
            if (Time.unscaledDeltaTime > 0f && Time.realtimeSinceStartup - _t0 > 3f)
            {
                float fps = 1f / Time.unscaledDeltaTime;
                _fpsMin = Mathf.Min(_fpsMin, fps);
                _fpsAccum += fps;
                _fpsSamples++;
            }
        }

        private IEnumerator Capture(string name)
        {
            yield return new WaitForEndOfFrame();
            _shot++;
            string file = Path.Combine(_dir, $"{_shot:00}_{name}.png");
            // Lecture du back buffer en fin d'image (UI overlay comprise)
            var tex = new Texture2D(Screen.width, Screen.height, TextureFormat.RGB24, false);
            tex.ReadPixels(new Rect(0, 0, Screen.width, Screen.height), 0, 0);
            tex.Apply();
            File.WriteAllBytes(file, tex.EncodeToPNG());
            Destroy(tex);
            Log($"Capture {Path.GetFileName(file)}");
        }

        private IEnumerator Start()
        {
            float duration = VextBridge.Config.AutoTestSeconds > 0 ? VextBridge.Config.AutoTestSeconds : 45f;
            yield return new WaitForSecondsRealtime(2.5f);
            yield return Capture("menu");

            var ui = FindFirstObjectByType<BreachlineHudAndDraftUI>();
            if (ui == null) { Log("ERREUR: UI introuvable"); yield return Finish(); yield break; }
            ui.StartBotMatch();
            Log("Partie hébergée + bot lancé");

            // Attente du début de manche
            float until = Time.realtimeSinceStartup + 40f;
            while (Time.realtimeSinceStartup < until && (MatchManager2v2.Instance == null || MatchManager2v2.Instance.Phase.Value != MatchPhase.PlayingRound))
                yield return null;
            if (MatchManager2v2.Instance == null || MatchManager2v2.Instance.Phase.Value != MatchPhase.PlayingRound)
            {
                Log("ERREUR: la manche n'a pas démarré (bot non connecté ?)");
                yield return Capture("echec_attente");
                yield return Finish();
                yield break;
            }
            yield return new WaitForSecondsRealtime(0.6f);
            yield return Capture("debut_manche");

            // Combat : captures régulières + draft + fin
            float end = Time.realtimeSinceStartup + duration;
            float nextShot = Time.realtimeSinceStartup + 2.5f;
            bool draftShot = false, overShot = false;
            int combat = 0;
            while (Time.realtimeSinceStartup < end)
            {
                var mgr = MatchManager2v2.Instance;
                if (mgr != null && mgr.Phase.Value == MatchPhase.CardDraft && !draftShot)
                {
                    draftShot = true;
                    yield return new WaitForSecondsRealtime(0.5f);
                    yield return Capture("draft");
                    // le joueur auto choisit une carte
                    if (mgr.ClientOfferedCardIds.Length > 0) mgr.SubmitCardPickServerRpc(mgr.ClientOfferedCardIds[0]);
                }
                if (mgr != null && mgr.Phase.Value == MatchPhase.PlayingRound) draftShot = false;
                if (mgr != null && mgr.Phase.Value == MatchPhase.MatchOver && !overShot)
                {
                    overShot = true;
                    yield return new WaitForSecondsRealtime(0.5f);
                    yield return Capture("fin_partie");
                    break;
                }
                if (Time.realtimeSinceStartup >= nextShot && mgr != null && mgr.Phase.Value == MatchPhase.PlayingRound)
                {
                    nextShot = Time.realtimeSinceStartup + 3f;
                    yield return Capture($"combat_{++combat:00}");
                }
                yield return null;
            }
            yield return Finish();
        }

        private IEnumerator Finish()
        {
            var mgr = MatchManager2v2.Instance;
            if (mgr != null) Log($"Score final BLEU {mgr.Team0Score.Value} - {mgr.Team1Score.Value} ROUGE, manche {mgr.CurrentRound.Value}");
            var players = FindObjectsByType<NetworkPlayerController2D>(FindObjectsSortMode.None);
            foreach (var p in players)
                Log($"Joueur {p.PlayerName.Value} équipe {p.TeamId.Value} pos {(Vector2)p.transform.position} pv {p.Health.Value} visible {p.GetComponent<SpriteRenderer>()?.enabled}");
            if (_fpsSamples > 0) Log($"FPS moyen {_fpsAccum / _fpsSamples:0} / min {_fpsMin:0}");
            Log(_errors.Count == 0 ? "Aucune erreur/exception" : $"{_errors.Count} erreur(s) :");
            foreach (var e in _errors) _report.AppendLine(e);
            File.WriteAllText(Path.Combine(_dir, "report.txt"), _report.ToString(), new UTF8Encoding(false));
            yield return new WaitForSecondsRealtime(0.3f);
            VextBotLauncher.StopAll();
            NetworkManager.Singleton?.Shutdown();
            Application.Quit();
        }
    }
}
