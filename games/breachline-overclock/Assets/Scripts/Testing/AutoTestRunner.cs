using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Text;
using Breachline.Combat;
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
    /// dans le dossier. Captures régulières ET sur événements (ennemi repéré, impact, mort, bannière, draft),
    /// analyse automatique des images (pixels magenta = shader manquant, image trop sombre / uniforme),
    /// contrôle des positions (hors carte) et des sprites manquants. Puis le jeu se ferme.
    /// </summary>
    public class AutoTestRunner : MonoBehaviour
    {
        private string _dir;
        private readonly StringBuilder _report = new StringBuilder();
        private readonly List<string> _errors = new List<string>();
        private readonly List<string> _warnings = new List<string>();
        private float _maxRunSpeed, _maxWalkSpeed, _noSpectateTime;
        private int _maxDashes, _hugFrames, _peekFrames, _overSpeed;
        private bool _recapShot, _plantedShot, _halfShot, _pingTested, _pingShot;
        private int _lastAttackTeam = -1;
        private bool _plantForced;
        private int _gearBuys;
        private int _spawnChecks, _spawnOutside;
        private bool _reloadShot;
        private int _plantAttempts, _plantAttemptRound = -1;
        private float _plantDiagUntil, _plantDiagNext;
        private bool _hugShot, _specShot, _smokeShot, _flashShot, _sensorShot, _spotShot;
        private int _utilBuys, _secondaryBuys, _revives, _deathsLocal;
        private bool _wasLocalAlive = true;
        private readonly Dictionary<NetworkPlayerController2D, bool> _aliveState = new Dictionary<NetworkPlayerController2D, bool>();
        private int _aliveRound = -1;
        private readonly Dictionary<NetworkPlayerController2D, int> _lastHealth = new Dictionary<NetworkPlayerController2D, int>();
        private readonly Dictionary<NetworkPlayerController2D, bool> _lastAlive = new Dictionary<NetworkPlayerController2D, bool>();
        private readonly HashSet<string> _outOfBoundsReported = new HashSet<string>();
        private int _shot;
        private float _t0;
        private float _fpsMin = float.MaxValue;
        private float _fpsAccum;
        private int _fpsSamples;
        private int _enemySeenShots, _hitShots, _deathShots, _bannerShots;
        private string _lastBanner = string.Empty;
        private int _framesEnemyVisible, _framesInRound;
        private int _kills, _timeouts, _maxFeed;
        private bool _clockShot;

        // Rythme (jeu stratégique lent)
        private struct RoundStat { public string Reason; public float Duration; public float FirstContact; public int Hit, Fired; }
        private readonly List<RoundStat> _rounds = new List<RoundStat>();
        private bool _prepShot, _siteShot, _contestShot, _noiseShot, _lastSeenShot;
        private float _ignoreFpsUntil;
        // Phase d'achat / économie / équipes
        private int _buyTestedRound = -1, _botCheckRound = -1, _purchases, _buyFailures, _visionMismatch;
        private bool _teamsChecked, _buyShot;
        private readonly List<string> _creditLog = new List<string>();
        private int _hitches, _killsDuringPause;
        private float _gapStill = -1f, _gapMoving = -1f;
        private static readonly System.Text.RegularExpressions.Regex RoundEndRx = new System.Text.RegularExpressions.Regex(
            @"Fin de manche \d+ : (.+?), durée ([\d.,]+)s, premier contact (\S+?)s?, précision (\d+)/(\d+)");

        // Demi-dimensions de l'arène (murs extérieurs à ±27 / ±17)
        private static readonly Vector2 ArenaHalf = new Vector2(27f, 17f);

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
                _errors.Add($"{type}: {msg}\n{stack}");
            else if (type == LogType.Warning && !msg.StartsWith("[Bot]"))
                _warnings.Add($"Avertissement Unity : {msg}");
            else if (msg.StartsWith("[Match]"))
            {
                if (msg.Contains(" élimine "))
                {
                    _kills++;
                    var mm = MatchManager2v2.Instance;
                    if (mm != null && mm.RoundEnding.Value) _killsDuringPause++;
                }
                var m = RoundEndRx.Match(msg);
                if (m.Success)
                {
                    _rounds.Add(new RoundStat
                    {
                        Reason = m.Groups[1].Value,
                        Duration = ParseF(m.Groups[2].Value),
                        FirstContact = m.Groups[3].Value == "aucun" ? -1f : ParseF(m.Groups[3].Value),
                        Hit = int.Parse(m.Groups[4].Value),
                        Fired = int.Parse(m.Groups[5].Value)
                    });
                }
                if (msg.Contains("Temps écoulé")) _timeouts++;
                // Les « touché » sont nombreux : on garde les événements importants dans le rapport
                if (!msg.Contains(" touché ")) Log(msg);
            }
        }

        private static float ParseF(string s) =>
            float.TryParse(s.Replace(',', '.'), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out float v) ? v : 0f;

        private void Log(string line) => _report.AppendLine($"[{Time.realtimeSinceStartup - _t0,6:0.0}s] {line}");

        private void Warn(string line)
        {
            _warnings.Add(line);
            Log("ATTENTION : " + line);
        }

        private void Update()
        {
            // Les captures (ReadPixels + PNG) figent l'image : on les exclut de la mesure
            if (Time.unscaledDeltaTime > 0f && Time.realtimeSinceStartup - _t0 > 3f && Time.realtimeSinceStartup > _ignoreFpsUntil)
            {
                if (Time.unscaledDeltaTime > 0.1f) _hitches++;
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
            _ignoreFpsUntil = Time.realtimeSinceStartup + 0.25f;
            string analysis = AnalyzeImage(tex, name);
            Destroy(tex);
            CheckUi(name);
            Log($"Capture {Path.GetFileName(file)} — {analysis}");
        }

        /// <summary>Statistiques simples sur l'image : luminance, pixels magenta (shader absent), uniformité.</summary>
        private string AnalyzeImage(Texture2D tex, string name)
        {
            var px = tex.GetPixels32();
            int samples = 0, magenta = 0, black = 0;
            double lum = 0, lumSq = 0;
            for (int i = 0; i < px.Length; i += 7)
            {
                var c = px[i];
                samples++;
                if (c.r > 230 && c.g < 40 && c.b > 230) magenta++;
                double l = (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255.0;
                if (l < 0.02) black++;
                lum += l;
                lumSq += l * l;
            }
            double mean = lum / samples;
            double std = System.Math.Sqrt(System.Math.Max(0, lumSq / samples - mean * mean));
            double magentaPct = 100.0 * magenta / samples;
            double blackPct = 100.0 * black / samples;
            if (magentaPct > 0.3) Warn($"{name} : {magentaPct:0.0}% de pixels magenta (shader/matériau manquant ?)");
            if (mean < 0.03) Warn($"{name} : image presque noire (luminance {mean:0.000})");
            if (std < 0.01) Warn($"{name} : image uniforme (rien d'affiché ?)");
            return $"lum {mean:0.000} ±{std:0.000}, noir {blackPct:0}%, magenta {magentaPct:0.00}%";
        }

        /// <summary>Vext profile, then online room creation and lookup against the configured API.</summary>
        private IEnumerator CheckOnline()
        {
            var cfg = VextBridge.Config;
            Log($"Vext : {(cfg.HasAuth ? "connecté" : "invité")}, profil « {cfg.Username} », {VextBridge.Friends.Count} ami(s), API {cfg.ApiBaseUrl}");
            if (cfg.HasAuth && string.IsNullOrEmpty(cfg.Username)) Warn("Jeton Vext présent mais profil non chargé");

            float t = Time.realtimeSinceStartup;
            var create = VextBridge.CreateOnlineRoomAsync(7777);
            while (!create.IsCompleted) yield return null;
            float createMs = (Time.realtimeSinceStartup - t) * 1000f;
            string code = create.IsFaulted ? null : create.Result?.code;
            if (string.IsNullOrEmpty(code)) { Warn("Création du salon en ligne impossible"); yield break; }

            t = Time.realtimeSinceStartup;
            var resolve = VextBridge.ResolveOnlineRoomAsync(code);
            while (!resolve.IsCompleted) yield return null;
            float resolveMs = (Time.realtimeSinceStartup - t) * 1000f;
            bool ok = !resolve.IsFaulted && resolve.Result != null && resolve.Result.code == code && !string.IsNullOrEmpty(resolve.Result.hostIp);
            if (!ok) Warn($"Salon {code} créé mais introuvable");
            else Log($"Salon en ligne {code} : créé en {createMs:0} ms, retrouvé en {resolveMs:0} ms");
        }

        private IEnumerator Start()
        {
            float duration = VextBridge.Config.AutoTestSeconds > 0 ? VextBridge.Config.AutoTestSeconds : 45f;
            yield return new WaitForSecondsRealtime(2.5f);
            yield return Capture("menu");
            // Paramètres : s'ouvrent et se ferment sans erreur
            if (SettingsMenu.Instance != null)
            {
                SettingsMenu.Instance.OpenSettings();
                yield return new WaitForSecondsRealtime(0.4f);
                if (!SettingsMenu.IsOpen) Warn("Le menu des paramètres ne s'ouvre pas");
                yield return Capture("parametres");
                SettingsMenu.Instance.CloseForTest();
                yield return new WaitForSecondsRealtime(0.2f);
            }
            else Warn("Menu des paramètres absent");

            if (VextBridge.Config.AutoTestOnline) yield return CheckOnline();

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
            yield return new WaitForSecondsRealtime(0.4f);
            CheckMissingSprites();
            CheckTeams();
            yield return Capture("debut_manche");

            float end = Time.realtimeSinceStartup + duration;
            float nextShot = Time.realtimeSinceStartup + 3f;
            float nextBoundsCheck = 0f;
            bool draftShot = false;
            int combat = 0;
            while (Time.realtimeSinceStartup < end)
            {
                var mgr = MatchManager2v2.Instance;
                var players = FindObjectsByType<NetworkPlayerController2D>(FindObjectsSortMode.None);
                var local = NetworkPlayerController2D.Local;

                if (ui.CombatHud != null) _maxFeed = Mathf.Max(_maxFeed, ui.CombatHud.KillFeedCount);
                if (!_clockShot && mgr != null && mgr.Phase.Value == MatchPhase.PlayingRound && mgr.RoundSecondsLeft.Value > 0 && mgr.RoundSecondsLeft.Value <= 8)
                {
                    _clockShot = true;
                    yield return Capture("chrono_fin");
                }

                // Phase d'achat : achat par le vrai bouton, vérif de l'or et de la vision
                if (mgr != null && mgr.BuyPhaseActive && _buyTestedRound != mgr.CurrentRound.Value && local != null && local.IsAlive.Value
                    && mgr.PrepSecondsLeft.Value <= mgr.BuySeconds - 2f)
                {
                    _buyTestedRound = mgr.CurrentRound.Value;
                    yield return TestBuy(ui, mgr, local);
                }
                // Fin de la phase d'achat : achats des bots + cohérence vision / arme
                if (mgr != null && mgr.Phase.Value == MatchPhase.PlayingRound && !mgr.BuyPhaseActive && !mgr.RoundEnding.Value
                    && _botCheckRound != mgr.CurrentRound.Value)
                {
                    _botCheckRound = mgr.CurrentRound.Value;
                    CheckLoadouts(mgr, players);
                }

                // Phase de préparation et sites
                if (mgr != null && mgr.Phase.Value == MatchPhase.PlayingRound)
                {
                    if (!_prepShot && mgr.PrepSecondsLeft.Value > 0 && mgr.PrepSecondsLeft.Value <= 3)
                    {
                        _prepShot = true;
                        // Phase d'achat : déplacement libre mais limité au camp
                        var cbp = local != null ? MatchManager2v2.CampBounds(local.TeamId.Value) : null;
                        if (cbp != null)
                        {
                            var bbp = cbp.Value; bbp.Expand(new Vector3(0.3f, 0.3f, 100f));
                            Vector3 lpp = local.transform.position;
                            if (!bbp.Contains(new Vector3(lpp.x, lpp.y, bbp.center.z))) Warn($"Joueur sorti de son camp pendant la phase d'achat ({(Vector2)lpp})");
                        }
                        yield return Capture("preparation");
                    }
                    // Charge : pose, charge posée, désamorçage
                    int actKind = 0;
                    foreach (var pa in players) if (pa != null && pa.IsAlive.Value && pa.ActionKind.Value != 0) { actKind = pa.ActionKind.Value; break; }
                    if (!_siteShot && actKind == 1) { _siteShot = true; yield return Capture("pose_charge"); }
                    if (!_plantedShot && mgr.Bomb.Value == MatchManager2v2.BombPhase.Planted) { _plantedShot = true; Log($"Charge posée sur {mgr.BombSite.Value} (attaque : équipe {mgr.AttackingTeam.Value})"); yield return new WaitForSecondsRealtime(0.4f); yield return Capture("charge_posee"); }
                    if (!_contestShot && actKind == 2) { _contestShot = true; yield return Capture("desamorcage"); }
                    if (_lastAttackTeam >= 0 && _lastAttackTeam != mgr.AttackingTeam.Value && !_halfShot) { _halfShot = true; Log($"Mi-temps : l'équipe {mgr.AttackingTeam.Value} passe en attaque (manche {mgr.CurrentRound.Value})"); yield return Capture("mi_temps"); }
                    _lastAttackTeam = mgr.AttackingTeam.Value;
                    // Pose vérifiée : si aucune charge n'a été posée naturellement, le joueur de test (attaquant) est placé sur un site
                    if (_plantAttempts < 3 && _plantAttemptRound != mgr.CurrentRound.Value && _rounds.Count >= 1 && MatchManager2v2.Plants == 0 && mgr.SitesOpen && mgr.PrepSecondsLeft.Value == 0
                        && mgr.Bomb.Value == MatchManager2v2.BombPhase.None && !mgr.RoundEnding.Value && local != null && local.IsServer && local.IsAlive.Value && mgr.IsAttacker(local.TeamId.Value))
                    {
                        // Point d'un site qu'aucun ennemi vivant ne voit (et pas trop proche d'eux)
                        ControlZone bestZ = null; int bestN = 1; Vector2 bestP = Vector2.zero;
                        foreach (var z in ControlZone.All)
                        {
                            if (z == null || bestZ != null) continue;
                            for (int k = 0; k < 16 && bestZ == null; k++)
                            {
                                Vector2 cand = (Vector2)z.transform.position + Random.insideUnitCircle * z.Radius * 0.8f;
                                if (!z.Contains(cand) || Physics2D.OverlapCircle(cand, 0.5f, 1 << 8) != null) continue;
                                bool seen = false;
                                foreach (var pe in players)
                                    if (pe != null && pe.IsAlive.Value && pe.TeamId.Value != local.TeamId.Value
                                        && (((Vector2)pe.transform.position - cand).magnitude < 3f || pe.CanSee(cand))) { seen = true; break; }
                                if (!seen) { bestZ = z; bestN = 0; bestP = cand; }
                            }
                        }                        if (bestZ != null && bestN == 0)
                        {
                            _plantForced = true; _plantAttempts++; _plantAttemptRound = mgr.CurrentRound.Value;
                            local.TestForceSite(bestZ);
                            var prb = local.GetComponent<Rigidbody2D>();
                            Vector2 to = bestP;
                            if (prb != null) { prb.position = to; prb.linearVelocity = Vector2.zero; }
                            local.transform.position = to;
                            Log($"Test : joueur placé sur le site {bestZ.Label} pour vérifier la pose ({bestN} défenseur(s) proche(s))");
                            _plantDiagUntil = Time.unscaledTime + 10f; _plantDiagNext = 0f;
                        }
                    }
                    if (local != null && Time.unscaledTime < _plantDiagUntil && Time.unscaledTime >= _plantDiagNext)
                    {
                        _plantDiagNext = Time.unscaledTime + 1f;
                        Vector2 lpd = local.transform.position;
                        var sz = MatchManager2v2.SiteAt(lpd);
                        Log($"  pose ? vivant {local.IsAlive.Value}, site {(sz != null ? sz.Label : "-")}, G {local.InteractHeld}, action {local.ActionKind.Value} {local.ActionProgress.Value:0.00}, vitesse {local.ObservedSpeed:0.00}, tir {local.BotWantsFire}, collé {local.IsHugging}, objectif {local.BotObjectiveName}");
                    }
                    if (!_reloadShot && local != null && local.IsAlive.Value && local.Weapon != null && local.Weapon.IsReloading) { _reloadShot = true; yield return Capture("rechargement"); }
                    // Ping du joueur de test (chemin humain : RequestPing → serveur → équipe)
                    if (!_pingTested && local != null && local.IsAlive.Value && mgr.PrepSecondsLeft.Value == 0 && !NetworkPlayerController2D.Frozen)
                    { _pingTested = true; local.RequestPing(3, (Vector2)(local.transform.position + local.transform.up * 3f)); }
                    if (!_pingShot && PingMarker.Active > 0) { _pingShot = true; yield return Capture("ping"); }
                }
                // Repères d'information (bruit entendu, dernière position connue)
                if (!_noiseShot && NoiseSystem.MarkerCount > 0) { _noiseShot = true; yield return Capture("repere_bruit"); }
                if (!_lastSeenShot && LastSeenMarker.Active > 0) { _lastSeenShot = true; yield return Capture("derniere_position"); }

                // Rythme lent : vitesses, dashs limités, collé au mur, spectateur
                foreach (var pl in players)
                {
                    if (pl == null || !pl.IsAlive.Value) continue;
                    _maxDashes = Mathf.Max(_maxDashes, pl.DashesUsedThisRound);
                    if (pl.IsHugging) _hugFrames++;
                    if (pl.IsPeeking) _peekFrames++;
                }
                if (local != null && local.IsAlive.Value && !local.IsSlowed && local.GetComponent<Rigidbody2D>() is Rigidbody2D srb && local.DashCooldown01 < 0.7f && !NetworkPlayerController2D.Frozen)
                {
                    float v = local.ObservedSpeed; // déplacement réel lissé (la vélocité brute inclut les impulsions de collision)
                    if (v < local.RunSpeed * 2f) // hors dash
                    {
                        if (local.IsRunningObserved) _maxRunSpeed = Mathf.Max(_maxRunSpeed, v);
                        else _maxWalkSpeed = Mathf.Max(_maxWalkSpeed, v);
                        if (v > local.RunSpeed * 1.1f && srb.linearVelocity.magnitude > local.RunSpeed * 1.1f && ++_overSpeed == 1) Log($"Survitesse : {v:0.00} u/s (vel {srb.linearVelocity.magnitude:0.00}, collé {local.IsHugging}, dashs {local.DashesUsedThisRound})");
                    }
                }
                if (!_hugShot && local != null && local.IsAlive.Value && local.IsHugging) { _hugShot = true; yield return Capture("colle_mur"); }
                if (!_recapShot && local != null && !local.IsAlive.Value && NetworkPlayerController2D.DeathRecap.Length > 0) { _recapShot = true; Log("Récap de mort : " + NetworkPlayerController2D.DeathRecap.Replace("\n", " / ")); yield return Capture("recap_mort"); }
                // Utilitaires et repérage d'équipe
                if (!_smokeShot && local != null && SmokeField.ActiveCount > 0 && SmokeField.NearestEdge(NetworkPlayerController2D.Viewer != null ? (Vector2)NetworkPlayerController2D.Viewer.transform.position : Vector2.zero) < 7f)
                { _smokeShot = true; yield return new WaitForSecondsRealtime(0.6f); yield return Capture("fumigene"); }
                if (!_flashShot && CombatHud.BlindAlpha > 0.3f) { _flashShot = true; yield return Capture("aveugle"); }
                if (!_sensorShot && UtilityCatalog.SensorsPlaced > 0) { _sensorShot = true; yield return Capture("capteur"); }
                if (!_spotShot && local != null && local.IsAlive.Value)
                {
                    foreach (var pl in players)
                        if (pl != null && pl.IsAlive.Value && pl.TeamId.Value != local.TeamId.Value && pl.IsSpotted && !local.CanSee(pl.transform.position)) { _spotShot = true; break; }
                    if (_spotShot) yield return Capture("repere_equipe");
                }
                if (local != null) { if (_wasLocalAlive && !local.IsAlive.Value) _deathsLocal++; _wasLocalAlive = local.IsAlive.Value; }
                // Une seule vie par manche : personne ne revient en cours de manche
                if (mgr != null)
                {
                    if (mgr.CurrentRound.Value != _aliveRound || mgr.Phase.Value != MatchPhase.PlayingRound || mgr.BuyPhaseActive) { _aliveState.Clear(); _aliveRound = mgr.CurrentRound.Value; }
                    else
                        foreach (var pl in players)
                        {
                            if (pl == null) continue;
                            if (_aliveState.TryGetValue(pl, out bool was) && !was && pl.IsAlive.Value)
                            { _revives++; Warn($"{pl.PlayerName.Value} est revenu en vie pendant la manche {mgr.CurrentRound.Value}"); }
                            _aliveState[pl] = pl.IsAlive.Value;
                        }
                }
                if (local != null && !local.IsAlive.Value && mgr != null && mgr.Phase.Value == MatchPhase.PlayingRound && !mgr.RoundEnding.Value)
                {
                    bool mateAlive = false;
                    foreach (var pl in players) if (pl != null && pl != local && pl.IsAlive.Value && pl.TeamId.Value == local.TeamId.Value) mateAlive = true;
                    if (mateAlive && NetworkPlayerController2D.Spectated == null) _noSpectateTime += Time.unscaledDeltaTime;
                    if (!_specShot && NetworkPlayerController2D.Spectated != null) { _specShot = true; yield return Capture("spectateur"); }
                }

                // Viseur : écart immobile vs en mouvement
                if (local != null && local.IsAlive.Value && local.GetComponent<Rigidbody2D>() is Rigidbody2D lrb)
                {
                    float sp = lrb.linearVelocity.magnitude;
                    if (sp < 0.1f) _gapStill = _gapStill < 0f ? CombatHud.CrosshairGap : Mathf.Min(_gapStill, CombatHud.CrosshairGap);
                    else if (sp > local.RunSpeed * 0.8f) _gapMoving = Mathf.Max(_gapMoving, CombatHud.CrosshairGap);
                }

                // Bannière (début / fin de manche)
                string banner = ui.CurrentBanner;
                if (!string.IsNullOrEmpty(banner) && banner != _lastBanner && _bannerShots < 4)
                {
                    _lastBanner = banner;
                    _bannerShots++;
                    yield return new WaitForSecondsRealtime(0.3f);
                    yield return Capture("banniere");
                }
                if (string.IsNullOrEmpty(banner)) _lastBanner = string.Empty;

                // Draft
                if (mgr != null && mgr.Phase.Value == MatchPhase.CardDraft && !draftShot)
                {
                    draftShot = true;
                    yield return new WaitForSecondsRealtime(0.5f);
                    yield return Capture("draft");
                    // le joueur auto choisit une carte s'il fait partie de l'équipe qui drafte
                    if (mgr.ClientOfferedCardIds.Length > 0) mgr.SubmitCardPickServerRpc(mgr.ClientOfferedCardIds[0]);
                }
                if (mgr != null && mgr.Phase.Value == MatchPhase.PlayingRound) draftShot = false;

                if (mgr != null && mgr.Phase.Value == MatchPhase.MatchOver)
                {
                    yield return new WaitForSecondsRealtime(0.5f);
                    yield return Capture("fin_partie");
                    break;
                }

                // Événements de combat
                string evt = null;
                bool enemyVisible = false;
                foreach (var p in players)
                {
                    if (p == null) continue;
                    var sr = p.GetComponent<SpriteRenderer>();
                    bool shown = sr != null && sr.enabled;
                    if (local != null && p != local && p.TeamId.Value != local.TeamId.Value && p.IsAlive.Value && shown) enemyVisible = true;

                    int hp = p.Health.Value;
                    if (_lastHealth.TryGetValue(p, out int prevHp) && hp < prevHp && (shown || p == local) && _hitShots < 3)
                    {
                        evt = "impact";
                        _hitShots++;
                    }
                    _lastHealth[p] = hp;

                    bool alive = p.IsAlive.Value;
                    if (_lastAlive.TryGetValue(p, out bool prevAlive) && prevAlive && !alive && _deathShots < 2)
                    {
                        evt = "mort";
                        _deathShots++;
                    }
                    _lastAlive[p] = alive;

                    if (Time.realtimeSinceStartup >= nextBoundsCheck)
                    {
                        Vector2 pos = p.transform.position;
                        string key = p.PlayerName.Value.ToString();
                        Vector2 half = ArenaLayout.HalfExtents ?? ArenaHalf;
                        if ((Mathf.Abs(pos.x) > half.x || Mathf.Abs(pos.y) > half.y) && _outOfBoundsReported.Add(key))
                            Warn($"{key} hors de la carte en {pos}");
                    }
                }
                if (Time.realtimeSinceStartup >= nextBoundsCheck) nextBoundsCheck = Time.realtimeSinceStartup + 1f;

                if (mgr != null && mgr.Phase.Value == MatchPhase.PlayingRound)
                {
                    _framesInRound++;
                    if (enemyVisible) _framesEnemyVisible++;
                }

                if (enemyVisible && _enemySeenShots < 2 && evt == null)
                {
                    _enemySeenShots++;
                    evt = "ennemi_visible";
                }

                if (evt != null)
                {
                    if (evt == "mort") yield return new WaitForSecondsRealtime(0.12f);
                    yield return Capture(evt);
                }
                else if (Time.realtimeSinceStartup >= nextShot && mgr != null && mgr.Phase.Value == MatchPhase.PlayingRound)
                {
                    nextShot = Time.realtimeSinceStartup + 4f;
                    yield return Capture($"combat_{++combat:00}");
                }
                yield return null;
            }
            yield return Finish();
        }

        private readonly HashSet<string> _uiIssues = new HashSet<string>();
        private static readonly Vector3[] Corners = new Vector3[4];

        /// <summary>
        /// Contrôle de l'interface affichée : texte coupé (plus haut/large que sa boîte) et éléments hors de l'écran.
        /// Chaque problème n'est signalé qu'une fois.
        /// </summary>
        private void CheckUi(string captureName)
        {
            var screen = new Rect(0, 0, Screen.width, Screen.height);
            foreach (var text in FindObjectsByType<UnityEngine.UI.Text>(FindObjectsSortMode.None))
            {
                if (!text.isActiveAndEnabled || string.IsNullOrWhiteSpace(text.text) || text.color.a < 0.05f) continue;
                var group = text.GetComponentInParent<CanvasGroup>();
                if (group != null && group.alpha < 0.05f) continue;

                var rt = text.rectTransform;
                Vector2 size = rt.rect.size;
                string label = $"{text.gameObject.name} « {Shorten(text.text)} »";
                float px = text.fontSize * (text.canvas != null ? text.canvas.scaleFactor : 1f);
                if (px < 10f)
                    ReportUi($"texte trop petit pour être lu : {label} ({px:0.0} px) [{captureName}]", text.gameObject.name + "#s");
                if (text.verticalOverflow == VerticalWrapMode.Truncate && text.preferredHeight > size.y + 2f)
                    ReportUi($"texte coupé en hauteur : {label} ({text.preferredHeight:0}>{size.y:0}) [{captureName}]", text.gameObject.name + "#h");
                if (text.horizontalOverflow == HorizontalWrapMode.Overflow && text.preferredWidth > size.x + 2f)
                    ReportUi($"texte qui déborde en largeur : {label} [{captureName}]", text.gameObject.name + "#w");

                rt.GetWorldCorners(Corners);
                var r = Rect.MinMaxRect(Corners[0].x, Corners[0].y, Corners[2].x, Corners[2].y);
                // On tolère quelques pixels ; on ne vérifie que la zone réellement occupée par le texte
                float usedW = Mathf.Min(r.width, text.preferredWidth * text.canvas.scaleFactor);
                var used = new Rect(r.center.x - usedW / 2f, r.y, usedW, r.height);
                if (used.xMin < -4 || used.xMax > screen.width + 4 || used.yMin < -4 || used.yMax > screen.height + 4)
                    ReportUi($"texte hors écran : {label} [{captureName}]", text.gameObject.name + "#o");
            }
        }

        private void ReportUi(string message, string key)
        {
            if (_uiIssues.Add(key)) Warn("Interface : " + message);
        }

        private static string Shorten(string s)
        {
            s = System.Text.RegularExpressions.Regex.Replace(s, "<.*?>", "").Replace("\n", " ");
            return s.Length > 40 ? s.Substring(0, 40) + "…" : s;
        }

        private void CheckMissingSprites()
        {
            int missing = 0;
            foreach (var sr in FindObjectsByType<SpriteRenderer>(FindObjectsSortMode.None))
            {
                if (sr.sprite != null) continue;
                missing++;
                if (missing <= 5) Warn($"SpriteRenderer sans sprite : {sr.gameObject.name}");
            }
            foreach (var r in FindObjectsByType<Renderer>(FindObjectsSortMode.None))
            {
                foreach (var m in r.sharedMaterials)
                {
                    if (m == null) { Warn($"Matériau manquant sur {r.gameObject.name}"); break; }
                    if (m.shader == null || !m.shader.isSupported || m.shader.name == "Hidden/InternalErrorShader")
                    {
                        Warn($"Shader non supporté sur {r.gameObject.name} ({(m.shader != null ? m.shader.name : "null")})");
                        break;
                    }
                }
            }
            Log($"Contrôle des sprites : {missing} manquant(s)");
        }

        /// <summary>Rythme : un jeu stratégique veut des manches longues, un premier contact tardif et des tirs posés.</summary>
        private void CheckTeams()
        {
            if (_teamsChecked) return;
            _teamsChecked = true;
            var mgr = MatchManager2v2.Instance;
            var players = FindObjectsByType<NetworkPlayerController2D>(FindObjectsSortMode.None);
            int blue = 0, red = 0, ai = 0;
            foreach (var p in players)
            {
                if (p.TeamId.Value == 0) blue++; else red++;
                if (p.IsAi.Value) ai++;
            }
            int want = VextBridge.Config.TeamSize > 0 ? VextBridge.Config.TeamSize : 3;
            int size = mgr != null ? mgr.TeamSize.Value : 0;
            Log($"Équipes : BLEU {blue} / ROUGE {red} ({ai} bots serveur), format annoncé {size}v{size}");
            if (blue != want || red != want) Warn($"Équipes incomplètes : {blue}v{red} au lieu de {want}v{want}");
        }

        /// <summary>Achète une arme abordable en cliquant sur le bouton de la boutique, puis vérifie or, arme et vision.</summary>
        private bool _sellTested;

        private IEnumerator TestBuy(BreachlineHudAndDraftUI ui, MatchManager2v2 mgr, NetworkPlayerController2D local)
        {
            var weapon = local.Weapon;
            if (weapon == null) { Warn("Pas de composant arme sur le joueur local"); yield break; }
            if (!ui.BuyMenuOpen) Warn($"Boutique fermée pendant la phase d'achat (manche {mgr.CurrentRound.Value})");
            if (!_buyShot) { _buyShot = true; yield return Capture("achat"); }
            int credits = weapon.Credits.Value;
            _creditLog.Add($"M{mgr.CurrentRound.Value}:{credits}");
            if (mgr.CurrentRound.Value == 1 && credits != MatchManager2v2.StartCredits)
                Warn($"Or de départ {credits} au lieu de {MatchManager2v2.StartCredits}");

            // Vision au pistolet (arme de départ ou après une mort)
            if (weapon.PrimaryIndex.Value < 0) CheckVision(local, "pistolet");

            // Une catégorie différente à chaque manche (couvre les profils de vision), la plus chère abordable
            var all = Breachline.Combat.WeaponCatalog.All;
            int wantCat = mgr.CurrentRound.Value % 6;
            int best = -1;
            int bestScore = int.MinValue;
            for (int i = 0; i < all.Count; i++)
            {
                // On garde de quoi acheter des utilitaires quand on peut
                int budget = credits >= 1200 ? credits - 550 : credits;
                if (!Breachline.Combat.WeaponCatalog.InShop(i) || all[i].Price > budget || weapon.Owns(i)) continue;
                int score = ((int)all[i].Category == wantCat ? 100000 : 0) + all[i].Price;
                if (score > bestScore) { bestScore = score; best = i; }
            }
            if (best < 0) { Log($"Achat : rien d'abordable avec {credits} or (économie)"); yield return BuyUtilities(ui, weapon); yield break; }
            var w = all[best];
            bool sec = NetworkWeapon2D.IsSecondaryWeapon(best);
            if (!ui.ClickBuy(best)) { _buyFailures++; Warn($"Bouton d'achat de {w.Name} inactif alors que {credits} >= {w.Price} or"); yield break; }
            yield return new WaitForSecondsRealtime(0.5f);
            bool slotOk = sec ? weapon.SecondaryIndex.Value == best && (weapon.PrimaryIndex.Value >= 0 || weapon.WeaponIndex.Value == best)
                              : weapon.PrimaryIndex.Value == best && weapon.WeaponIndex.Value == best;
            // L'arme remplacée est revendue : on peut avoir un peu plus que « or - prix »
            bool ok = slotOk && weapon.Credits.Value >= credits - w.Price;
            if (!ok) { _buyFailures++; Warn($"Achat de {w.Name} non appliqué (principale {weapon.PrimaryIndex.Value}, secondaire {weapon.SecondaryIndex.Value}, or {weapon.Credits.Value})"); yield break; }
            _purchases++;
            if (sec) _secondaryBuys++;
            yield return BuyUtilities(ui, weapon);
            // Revente : re-cliquer un article acheté pendant la phase le rembourse au prix fort
            if (!_sellTested)
            {
                for (int k = 0; k < UtilityCatalog.Count; k++)
                {
                    int si = UtilityCatalog.ShopBase + k;
                    if (!weapon.Owns(si)) continue;
                    _sellTested = true;
                    int before = weapon.Credits.Value;
                    ui.ClickBuy(si);
                    yield return new WaitForSecondsRealtime(0.4f);
                    if (weapon.Owns(si) || weapon.Credits.Value != before + UtilityCatalog.Prices[k])
                        Warn($"Revente de {UtilityCatalog.Names[k]} non appliquée (or {before} → {weapon.Credits.Value})");
                    else Log($"Revente : {UtilityCatalog.Names[k]} remboursé {UtilityCatalog.Prices[k]} or");
                    ui.ClickBuy(si); // on le rachète
                    yield return new WaitForSecondsRealtime(0.4f);
                    break;
                }
                ui.ShowTabForTest(3);
                yield return new WaitForSecondsRealtime(0.2f);
                yield return Capture("boutique_equipement");
                ui.ShowTabForTest(1);
            }
            Log($"Achat : {w.Name} ({Breachline.Combat.WeaponCatalog.CategoryLabel(w.Category)}) pour {w.Price} or, reste {weapon.Credits.Value} — vision attendue {w.VisionRange:0} u / {w.VisionAngle:0}°");
            yield return null;
            CheckVision(local, w.Name);

            // Changement d'arme : la vision suit l'arme en main
            weapon.RequestSwitch(1);
            yield return new WaitForSecondsRealtime(0.3f);
            CheckVision(local, "pistolet (touche 2)");
            weapon.RequestSwitch(0);
            yield return new WaitForSecondsRealtime(0.3f);
            CheckVision(local, w.Name + " (touche 1)");
        }

        /// <summary>Achète les utilitaires abordables (même chemin qu'un joueur : boutons de la boutique).</summary>
        private IEnumerator BuyUtilities(BreachlineHudAndDraftUI ui, NetworkWeapon2D weapon)
        {
            for (int k = 0; k < UtilityCatalog.Count; k++)
            {
                int price = UtilityCatalog.Prices[k];
                if (weapon.HasUtility((UtilityKind)k) || weapon.Credits.Value < price) continue;
                int before = weapon.Credits.Value;
                if (!ui.ClickBuy(UtilityCatalog.ShopBase + k)) { _buyFailures++; Warn($"Bouton {UtilityCatalog.Names[k]} inactif avec {before} or"); continue; }
                yield return new WaitForSecondsRealtime(0.3f);
                if (!weapon.HasUtility((UtilityKind)k) || weapon.Credits.Value != before - price)
                { _buyFailures++; Warn($"Achat de {UtilityCatalog.Names[k]} non appliqué (or {weapon.Credits.Value})"); continue; }
                _utilBuys++;
                Log($"Achat : {UtilityCatalog.Names[k]} pour {price} or, reste {weapon.Credits.Value}");
            }
            // Armure puis un accessoire compatible (même chemin qu'un joueur)
            foreach (var g in new[] { Gear.Armor, Gear.FastMag, Gear.Grip, Gear.Scope2 })
            {
                int idx = GearCatalog.ShopBase + (int)g;
                int price = GearCatalog.Prices[(int)g];
                if (weapon.Owns(idx) || weapon.Credits.Value < price || !weapon.GearFits(idx)) continue;
                int before = weapon.Credits.Value;
                int magBefore = weapon.CurrentWeapon.MagSize; float relBefore = weapon.CurrentWeapon.ReloadSeconds;
                if (!ui.ClickBuy(idx)) { _buyFailures++; Warn($"Bouton {GearCatalog.Names[(int)g]} inactif avec {before} or"); continue; }
                yield return new WaitForSecondsRealtime(0.3f);
                if (!weapon.Owns(idx) || weapon.Credits.Value != before - price) { _buyFailures++; Warn($"Achat de {GearCatalog.Names[(int)g]} non appliqué"); continue; }
                _gearBuys++;
                Log($"Achat : {GearCatalog.Names[(int)g]} pour {price} or, reste {weapon.Credits.Value} — arme en main : chargeur {magBefore}→{weapon.CurrentWeapon.MagSize}, recharge {relBefore:0.00}→{weapon.CurrentWeapon.ReloadSeconds:0.00}s");
                break;
            }
        }

        private void CheckVision(NetworkPlayerController2D p, string what)
        {
            if (p.Weapon == null) return;
            var w = p.Weapon.CurrentWeapon;
            float got = p.ViewDistance;
            if (Mathf.Abs(got - w.VisionRange) > 0.01f)
            {
                _visionMismatch++;
                Warn($"Vision de {p.PlayerName.Value} : {got:0.0} u avec {w.Name} (attendu {w.VisionRange:0.0}) — {what}");
            }
        }

        private void CheckLoadouts(MatchManager2v2 mgr, NetworkPlayerController2D[] players)
        {
            int ai = 0, armed = 0;
            var names = new StringBuilder();
            foreach (var p in players)
            {
                if (p == null || p.Weapon == null) continue;
                if (p.IsAi.Value)
                {
                    ai++;
                    if (p.Weapon.PrimaryIndex.Value >= 0) armed++;
                    names.Append($"{p.PlayerName.Value}={p.Weapon.CurrentWeapon.Name}({p.Weapon.Credits.Value}), ");
                }
                if (p.IsAlive.Value) CheckVision(p, "début de manche");
            }
            Log($"Manche {mgr.CurrentRound.Value} — bots armés {armed}/{ai} : {names.ToString().TrimEnd(',', ' ')}");
            // Spawns : chacun doit partir de la zone de son camp
            int outside = 0;
            foreach (var p in FindObjectsByType<NetworkPlayerController2D>(FindObjectsSortMode.None))
            {
                var cb = MatchManager2v2.CampBounds(p.TeamId.Value);
                if (cb == null) continue;
                var bb = cb.Value; bb.Expand(new Vector3(0.5f, 0.5f, 100f));
                if (!bb.Contains(new Vector3(p.transform.position.x, p.transform.position.y, bb.center.z))) { outside++; Log($"  hors camp : {p.PlayerName.Value} en {(Vector2)p.transform.position}"); }
            }
            _spawnChecks++;
            if (outside > 0) { _spawnOutside += outside; Warn($"{outside} joueur(s) apparu(s) hors de la zone de leur camp (manche {mgr.CurrentRound.Value})"); }
            bool pistolRound = mgr.CurrentRound.Value == mgr.HalfRounds + 1; // or remis à zéro après la mi-temps
            if (mgr.CurrentRound.Value >= 2 && !pistolRound && ai > 0 && armed == 0) Warn($"Aucun bot n'a acheté d'arme à la manche {mgr.CurrentRound.Value}");
        }

        private void ReportPacing()
        {
            int fired = Breachline.Combat.NetworkWeapon2D.PelletsFired, hit = Breachline.Combat.NetworkProjectile2D.PelletsHit;
            Log($"Précision globale : {hit}/{fired} plombs ({(fired > 0 ? 100f * hit / fired : 0f):0}%)");
            Log($"Achats : {_purchases} réussi(s), {_buyFailures} échec(s), or par manche {string.Join(" ", _creditLog)}, écarts de vision {_visionMismatch}");
            if (_purchases == 0) Warn("Aucun achat réussi pendant la partie");
            Log($"Bruits émis : {NoiseSystem.EmittedCount}, repères affichés : {NoiseSystem.MarkerCount}, dernières positions : {LastSeenMarker.Count}");
            Log($"Saccades (>100 ms hors captures) : {_hitches}");
            if (_hitches > 3) Warn($"{_hitches} saccades de plus de 100 ms pendant la partie");
            if (_killsDuringPause > 0) Warn($"{_killsDuringPause} élimination(s) pendant la pause de fin de manche");
            Log($"Vitesses max : course {_maxRunSpeed:0.00} u/s, marche {_maxWalkSpeed:0.00} u/s ; dashs max par manche {_maxDashes} ; images collé au mur {_hugFrames}, décalé {_peekFrames} ; sans spectateur {_noSpectateTime:0.0}s");
            if (_overSpeed > 10) Warn($"Vitesse au-delà de la course ({_overSpeed} images) : ralentissement non appliqué ?");
            if (_maxDashes > 2) Warn($"{_maxDashes} dashs dans une manche (limite 2)");
            if (_hugFrames == 0) Warn("Personne ne s'est collé au mur pendant la partie");
            if (_noSpectateTime > 2f) Warn($"Mort sans suivre de coéquipier vivant pendant {_noSpectateTime:0.0}s");
            Log($"Utilitaires : {UtilityCatalog.Thrown} lancé(s) — fumigènes {UtilityCatalog.SmokesPopped}, flashs {UtilityCatalog.FlashesPopped} ({UtilityCatalog.PlayersBlinded} aveuglé(s)), capteurs {UtilityCatalog.SensorsPlaced} ({UtilityCatalog.SensorReveals} révélation(s)) ; achats test : {_utilBuys} utilitaire(s), {_secondaryBuys} secondaire(s)");
            Log($"Repérage : {NetworkPlayerController2D.SpotEvents} ennemi(s) repéré(s), dont {NetworkPlayerController2D.CoverSpots} depuis un mur ; ralentis après impact : {NetworkPlayerController2D.HitSlows} ; retours en vie en cours de manche : {_revives}");
            if (UtilityCatalog.Thrown == 0) Warn("Aucun utilitaire lancé pendant la partie");
            var lp = NetworkPlayerController2D.Local;
            Log($"Carte : {ArenaLayout.Label} (échelle {ArenaLayout.ScaleX:0.00}) ; PV max {(lp != null ? lp.MaxHealth : 0)} ; tirs à la tête {Breachline.Combat.NetworkWeapon2D.CritShots} (reçus {NetworkPlayerController2D.HeadshotsTaken}, mortels {NetworkPlayerController2D.HeadshotKills}) ; armure : {NetworkPlayerController2D.ArmorAbsorbed} dégâts absorbés ; équipement acheté {GearCatalog.Bought} (test {_gearBuys})");
            if (lp != null && lp.MaxHealth != 100) Warn($"PV max {lp.MaxHealth} (attendu 100)");
            if (GearCatalog.Bought == 0) Warn("Aucun équipement (armure/accessoire) acheté");
            if (ArenaLayout.AppliedFor <= 0) Warn("Carte selon le format non appliquée");
            Log($"Touches confirmées au tireur : {NetworkPlayerController2D.HitConfirms} ; reventes {Breachline.Combat.NetworkWeapon2D.Sold} ; rachats {BreachlineHudAndDraftUI.Rebuys} ; mini-carte {(TacticalHud.MinimapReady ? "prête" : "absente")} ({TacticalHud.MinimapDots} point(s))");
            if (!TacticalHud.MinimapReady) Warn("Mini-carte jamais construite");
            Log($"Munitions : {Breachline.Combat.NetworkWeapon2D.Reloads} rechargement(s), {Breachline.Combat.NetworkWeapon2D.DryFires} tir(s) refusé(s) à vide ; spawns vérifiés {_spawnChecks} manche(s), hors camp {_spawnOutside}");
            if (Breachline.Combat.NetworkWeapon2D.Reloads == 0) Warn("Aucun rechargement pendant la partie");
            int rejectedShots = Breachline.Combat.NetworkWeapon2D.RejectedShots;
            Log($"Anti-triche : {rejectedShots} tir(s) refusé(s) par le serveur (cadence ou position du canon)");
            // Honest clients and bots should almost never trip the server checks: many refusals mean they are too strict.
            if (rejectedShots > Mathf.Max(3, Breachline.Combat.NetworkWeapon2D.PelletsFired / 50)) Warn($"Contrôles serveur trop stricts : {rejectedShots} tir(s) légitime(s) refusé(s)");
            Log($"Anti-triche : {NetworkPlayerController2D.MovementCorrections} position(s) corrigée(s), {NetworkPlayerController2D.MovementKicks} exclusion(s)");
            if (NetworkPlayerController2D.MovementCorrections > 0) Warn($"Contrôle de déplacement trop strict : {NetworkPlayerController2D.MovementCorrections} joueur(s) honnête(s) replacé(s)");
            Log($"Charge : {MatchManager2v2.Plants} posée(s), {MatchManager2v2.Defuses} désamorcée(s), {MatchManager2v2.Explosions} explosion(s) ; mi-temps {MatchManager2v2.Halftimes} ; pings envoyés {NetworkPlayerController2D.PingsSent}, affichés {PingSystem.Shown}");
            var mgrH = MatchManager2v2.Instance;
            if (mgrH != null && _rounds.Count > mgrH.HalfRounds && MatchManager2v2.Halftimes == 0) Warn($"Aucun changement de camp après {_rounds.Count} manches (mi-temps prévue après {mgrH.HalfRounds})");
            if (MatchManager2v2.Plants == 0 && (_plantForced || _rounds.Count >= 3)) Warn("Aucune charge posée en " + _rounds.Count + " manches" + (_plantForced ? " (même avec le joueur de test sur un site)" : ""));
            else if (_plantForced) Log("Pose de la charge vérifiée via le joueur de test");
            if (NetworkPlayerController2D.PingsSent == 0) Warn("Aucun ping envoyé");
            else if (PingSystem.Shown == 0) Warn("Pings envoyés mais jamais affichés");
            if (UtilityCatalog.SensorsPlaced > 0 && UtilityCatalog.SensorReveals == 0) Warn($"{UtilityCatalog.SensorsPlaced} capteur(s) posé(s) sans jamais révéler d'ennemi");
            if (_recapShot == false && _deathsLocal > 0) Warn("Joueur mort sans récapitulatif de mort");
            if (_utilBuys == 0) Warn("Aucun utilitaire acheté par le joueur de test");
            if (NetworkPlayerController2D.SpotEvents == 0) Warn("Aucun ennemi repéré par l'équipe (mur tenu / capteur)");
            if (Breachline.Combat.NetworkProjectile2D.PelletsHit > 0 && NetworkPlayerController2D.HitSlows == 0) Warn("Impacts sans ralentissement");
            Log($"Viseur : écart immobile {_gapStill:0.0}px, en course {_gapMoving:0.0}px");
            Log($"Track C : scoreboard {TacticalHud.ScoreboardOpens}, indicateurs dégâts {CombatHud.DamageIndicatorsShown}, dernier bonus défaite {MatchManager2v2.LastLossBonusApplied}, images décalé {_peekFrames}");
            var sidearm = WeaponCatalog.GetByIndex(WeaponCatalog.SidearmIndex);
            if (sidearm.Range > 9.5f || sidearm.VisionRange > 7.5f)
                _errors.Add($"ERREUR: portée/vision pistolet hors plage (portée {sidearm.Range:0.0}u, vision {sidearm.VisionRange:0.0}u)");
            var sniper = WeaponCatalog.GetByIndex(WeaponCatalog.IndexOf(WeaponType.Sniper));
            var shotgun = WeaponCatalog.GetByIndex(WeaponCatalog.IndexOf(WeaponType.Shotgun));
            if (sniper.VisionAngle > 15f || shotgun.VisionAngle < 130f || sniper.VisionRange <= shotgun.VisionRange)
                _errors.Add($"ERREUR: cône vision sniper/pompe invalide (sniper {sniper.VisionRange:0.0}u/{sniper.VisionAngle:0}° vs pompe {shotgun.VisionRange:0.0}u/{shotgun.VisionAngle:0}°)");
            Log($"Armes (pistolet) : portée {sidearm.Range:0.0}u, vision {sidearm.VisionRange:0.0}u | sniper {sniper.VisionRange:0.0}u/{sniper.VisionAngle:0}° | pompe {shotgun.VisionRange:0.0}u/{shotgun.VisionAngle:0}°");
            if (_gapStill >= 0f && _gapMoving >= 0f && _gapMoving <= _gapStill + 2f)
                Warn("Le viseur ne s'écarte pas en courant (pénalité de mouvement invisible)");

            if (_rounds.Count == 0) { Log("Rythme : aucune manche terminée"); return; }
            float sumDur = 0f, sumContact = 0f;
            int contacts = 0;
            var reasons = new Dictionary<string, int>();
            foreach (var r in _rounds)
            {
                sumDur += r.Duration;
                if (r.FirstContact >= 0f) { sumContact += r.FirstContact; contacts++; }
                string key = r.Reason.StartsWith("capture") ? "capture" : r.Reason;
                reasons[key] = reasons.TryGetValue(key, out int n) ? n + 1 : 1;
            }
            float avg = sumDur / _rounds.Count;
            var rs = new StringBuilder();
            foreach (var kv in reasons) rs.Append($"{kv.Key} {kv.Value}, ");
            Log($"Rythme : {_rounds.Count} manche(s), durée moyenne {avg:0.0}s, premier contact moyen {(contacts > 0 ? (sumContact / contacts).ToString("0.0") + "s" : "aucun")}, fins : {rs.ToString().TrimEnd(',', ' ')}");
            bool shortTest = VextBridge.Config.RoundSeconds > 0f && VextBridge.Config.RoundSeconds < 60f;
            if (!shortTest && avg < 35f) Warn($"Manches trop courtes ({avg:0.0}s en moyenne) : rythme trop rapide pour un jeu stratégique");
            if (!shortTest && contacts > 0 && sumContact / contacts < 8f) Warn($"Premier contact trop tôt ({sumContact / contacts:0.0}s) : pas le temps de se placer");
        }

        private IEnumerator Finish()
        {
            var mgr = MatchManager2v2.Instance;
            if (mgr != null) Log($"Score final BLEU {mgr.Team0Score.Value} - {mgr.Team1Score.Value} ROUGE, manche {mgr.CurrentRound.Value}");
            var players = FindObjectsByType<NetworkPlayerController2D>(FindObjectsSortMode.None);
            foreach (var p in players)
                Log($"Joueur {p.PlayerName.Value} équipe {p.TeamId.Value} pos {(Vector2)p.transform.position} pv {p.Health.Value}/{p.MaxHealth} visible {p.GetComponent<SpriteRenderer>()?.enabled}");
            if (_fpsSamples > 0) Log($"FPS moyen {_fpsAccum / _fpsSamples:0} / min {_fpsMin:0}");
            if (_framesInRound > 0) Log($"Ennemi visible {100f * _framesEnemyVisible / _framesInRound:0}% du temps de manche");
            if (_hitShots == 0) Warn("Aucun impact capturé (personne n'a été touché à l'écran)");

            // Sons : chaque son doit être audible, et les sons de combat doivent avoir été joués
            var played = new StringBuilder();
            foreach (Breachline.Audio.SfxId id in System.Enum.GetValues(typeof(Breachline.Audio.SfxId)))
            {
                float peak = Breachline.Audio.Sfx.Peak(id);
                if (peak < 0.05f) Warn($"Son {id} quasi muet (crête {peak:0.000})");
                Breachline.Audio.Sfx.PlayCount.TryGetValue(id, out int n);
                played.Append($"{id} {n}, ");
            }
            Log($"Sons joués : {played.ToString().TrimEnd(',', ' ')}");
            Breachline.Audio.Sfx.PlayCount.TryGetValue(Breachline.Audio.SfxId.Shot, out int shots);
            Breachline.Audio.Sfx.PlayCount.TryGetValue(Breachline.Audio.SfxId.ShotHeavy, out int heavy);
            if (shots + heavy == 0) Warn("Aucun son de tir joué");

            ReportPacing();

            // Fil des éliminations
            if (_kills > 0 && _maxFeed == 0) Warn($"{_kills} élimination(s) mais le fil des éliminations est resté vide");
            Log($"Éliminations : {_kills}, lignes max du fil : {_maxFeed}, chrono écoulé : {_timeouts} fois");

            var head = new StringBuilder();
            bool ok = _errors.Count == 0 && _warnings.Count == 0;
            head.AppendLine(ok ? "VERDICT : OK" : $"VERDICT : À VÉRIFIER — {_errors.Count} erreur(s), {_warnings.Count} avertissement(s)");
            foreach (var w in _warnings) head.AppendLine("  - " + w);
            head.AppendLine();
            _report.Insert(0, head.ToString());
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
