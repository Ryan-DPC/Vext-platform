using Breachline.Cards;
using Breachline.Combat;
using Breachline.Game;
using Breachline.Player;
using Breachline.Vext;
using Unity.Netcode;
using Unity.Netcode.Transports.UTP;
using System.Collections;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.InputSystem.UI;
using UnityEngine.UI;

namespace Breachline.UI
{
    /// <summary>
    /// Self-contained runtime UI for Host/Join menu, 2v2 Score/HP HUD, and Overclock Card Draft.
    /// </summary>
    public class BreachlineHudAndDraftUI : MonoBehaviour
    {
        private Canvas _canvas;
        private GameObject _menuPanel;
        private GameObject _hudPanel;
        private GameObject _draftPanel;
        private GameObject _matchOverPanel;

        private InputField _ipInput;
        private InputField _vextEmailInput;
        private InputField _vextPasswordInput;
        private GameObject _vextLoginBox;
        private Text _vextBadgeText;
        private Text _scoreText;
        private Text _phaseText;
        private Text _hpText;
        private Text _matchOverText;
        private Text _weaponLabel;
        private Text _skinLabel;
        private Image _skinSwatch;
        private int _selectedBotSize = 4;
        private Text _playMainLabel;
        private GameObject _missionStage;
        private GameObject _lanStage;
        private GameObject _vextStage;
        private Transform _cardsContainer;
        private Transform _friendsList;
        private Text _menuStatusText;
        private GameObject _addBotBtn;
        private GameObject _replayBtn;
        private Coroutine _joinRoutine;
        private Text _onlineLabel;
        private bool _searchingOnline;

        private Font _font;
        private GameObject _menuWrap;
        private Transform _menuRow, _profileCol;
        private bool _reportedResult;
        private int _selectedWeaponIdx;
        private int _selectedSkinIdx;
        private string _lastPresenceKey;
        public CombatHud CombatHud { get; private set; }
        private CanvasGroup _bannerGroup;
        private Text _bannerTitle;
        private Text _bannerSub;
        private float _bannerStart = -10f;
        private float _bannerDuration;
        private int _lastRoundSeen = -1;
        private int _lastScore0 = -1;
        private int _lastScore1 = -1;

        /// <summary>Texte affiché par la bannière (lu par l'auto-test).</summary>
        public string CurrentBanner => _bannerGroup != null && _bannerGroup.alpha > 0.05f ? _bannerTitle.text : string.Empty;

        private void ShowBanner(string title, string subtitle, Color color, float duration)
        {
            _bannerTitle.text = title;
            _bannerTitle.color = color;
            // Écran vertical : sous-titre sur plusieurs lignes (sinon il déborde)
            bool portrait = Screen.height > Screen.width;
            _bannerSub.text = portrait ? subtitle.Replace(" — ", "\n").Replace(" · ", "\n") : subtitle;
            _bannerSub.rectTransform.sizeDelta = portrait ? new Vector2(Mathf.Min(900f, Screen.width - 30f), 80f) : new Vector2(900f, 24f);
            _bannerSub.rectTransform.anchoredPosition = new Vector2(0f, portrait ? -54f : -26f);
            _bannerStart = Time.unscaledTime;
            _bannerDuration = duration;
        }

        private void UpdateBanner(MatchManager2v2 mgr, NetworkPlayerController2D localPlayer)
        {
            if (mgr.InWaitingRoom)
            {
                // The scores go back to zero before a rematch: that is not a won round
                _lastRoundSeen = -1;
                _lastAttackSeen = -1;
                _bannerGroup.alpha = 0f;
                return;
            }
            int round = mgr.CurrentRound.Value, s0 = mgr.Team0Score.Value, s1 = mgr.Team1Score.Value;
            if (_lastRoundSeen < 0) { _lastRoundSeen = 0; _lastScore0 = s0; _lastScore1 = s1; }

            if (s0 != _lastScore0 || s1 != _lastScore1)
            {
                bool blueWon = s0 > _lastScore0;
                _lastScore0 = s0; _lastScore1 = s1;
                int myTeam = localPlayer != null ? localPlayer.TeamId.Value : -1;
                bool iWon = myTeam == (blueWon ? 0 : 1);
                string title = myTeam < 0 ? $"MANCHE POUR L'ÉQUIPE {(blueWon ? "BLEUE" : "ROUGE")}" : iWon ? "MANCHE REMPORTÉE" : "MANCHE PERDUE";
                Color col = myTeam < 0 ? Color.white : iWon ? new Color(0.45f, 0.95f, 0.6f) : new Color(1f, 0.42f, 0.42f);
                string how = mgr.LastRoundEnd.Value switch
                {
                    MatchManager2v2.RoundEndReason.BombExploded => $"Charge explosée sur le site {mgr.BombSite.Value}   ·   ",
                    MatchManager2v2.RoundEndReason.BombDefused => "Charge désamorcée   ·   ",
                    MatchManager2v2.RoundEndReason.Timeout => "Temps écoulé — la défense tient   ·   ",
                    MatchManager2v2.RoundEndReason.Forfeit => "Abandon : plus aucun joueur en face   ·   ",
                    _ => "Équipe adverse éliminée   ·   "
                };
                string sub = $"{how}BLEU {s0} — {s1} ROUGE";
                ShowBanner(title, sub, col, 2.4f);
                Breachline.Audio.Sfx.PlayUi(myTeam < 0 || iWon ? Breachline.Audio.SfxId.RoundWin : Breachline.Audio.SfxId.RoundLose, 0.8f);
            }
            else if (round != _lastRoundSeen && mgr.Phase.Value == MatchPhase.PlayingRound)
            {
                _lastRoundSeen = round;
                bool swapped = _lastAttackSeen >= 0 && _lastAttackSeen != mgr.AttackingTeam.Value;
                _lastAttackSeen = mgr.AttackingTeam.Value;
                bool atk = localPlayer != null && mgr.IsAttacker(localPlayer.TeamId.Value);
                string role = localPlayer == null ? "" : atk
                    ? "ATTAQUE — posez la charge sur A ou B (G maintenu) — "
                    : "DÉFENSE — empêchez la pose, désamorcez la charge (G) — ";
                if (swapped)
                    ShowBanner("MI-TEMPS — CHANGEMENT DE CAMP", $"{role}or remis à zéro · V : ping d'équipe", new Color(0.55f, 0.8f, 1f), 3.2f);
                else
                    ShowBanner($"MANCHE {round}", $"{role}Maj : marche · Ctrl : coller au mur · V : ping",
                        new Color(0.96f, 0.62f, 0.04f), 2.4f);
                Breachline.Audio.Sfx.PlayUi(Breachline.Audio.SfxId.RoundStart, 0.7f);
            }

            float t = Time.unscaledTime - _bannerStart;
            float a = t < 0.15f ? t / 0.15f : t > _bannerDuration - 0.4f ? Mathf.Clamp01((_bannerDuration - t) / 0.4f) : 1f;
            _bannerGroup.alpha = t > _bannerDuration ? 0f : a;
        }
        private int _lastAttackSeen = -1;
        private bool _botPickedThisDraft;
        private float _nextSocialRefresh = 20f;

        private void Awake()
        {
            // A dedicated server has no screen and no local player.
            if (VextBridge.Config.IsServer)
            {
                enabled = false;
                return;
            }
            _selectedWeaponIdx = PlayerPrefs.GetInt("vext_weapon_idx", 0);
            _selectedSkinIdx = PlayerPrefs.GetInt("vext_skin_idx", 0);
            _font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            EnsureEventSystem();
            BuildCanvas();
        }

        private void Start()
        {
            if (VextBridge.Config.IsBot)
            {
                // Instance bot : pas besoin de 60+ images/s, et on lance le réseau tout de suite
                Application.targetFrameRate = 30;
                StartCoroutine(BotNetworkRoutine());
            }
        }

        private IEnumerator BotNetworkRoutine()
        {
            yield return null;
            var nm = NetworkManager.Singleton;
            if (nm == null) yield break;
            var transport = nm.GetComponent<UnityTransport>();

            if (VextBridge.Config.BotHost)
            {
                if (transport != null) transport.SetConnectionData("0.0.0.0", VextBridge.Config.Port);
                Breachline.Game.HostConnectionGate.Install(nm);
                nm.StartHost();
                Debug.Log($"[Bot] Hôte démarré sur le port {VextBridge.Config.Port}");
                // L'hôte bot se ferme quand le joueur humain est parti
                float idleSince = Time.realtimeSinceStartup;
                bool hadGuest = false;
                while (true)
                {
                    yield return new WaitForSecondsRealtime(1f);
                    int clients = nm.IsListening ? nm.ConnectedClientsList.Count : 0;
                    if (clients > 1) { hadGuest = true; idleSince = Time.realtimeSinceStartup; }
                    else if ((hadGuest && Time.realtimeSinceStartup - idleSince > 5f) || Time.realtimeSinceStartup - idleSince > 120f)
                    {
                        Debug.Log("[Bot] Plus de joueur, fermeture.");
                        Application.Quit();
                        yield break;
                    }
                }
            }

            // "online" follows the same path as the "play online" button
            bool playOnline = VextBridge.Config.BotJoinAddress == "online";
            if (!NetworkEndpoint.TryParse(VextBridge.Config.BotJoinAddress, VextBridge.Config.Port, out NetworkEndpoint target))
            {
                Debug.LogError($"[Bot] Adresse invalide : {VextBridge.Config.BotJoinAddress}");
                Application.Quit(1);
                yield break;
            }

            var signIn = VextBridge.SignInBotAsync();
            while (!signIn.IsCompleted) yield return null;

            // Rejoint l'hôte, en réessayant pendant une minute
            float giveUp = Time.realtimeSinceStartup + 60f;
            bool wasConnected = false;
            while (true)
            {
                if (Breachline.Testing.BotDiagnostics.ShouldBeAway())
                {
                    if (nm.IsListening) { nm.Shutdown(); Debug.Log("[Bot] Left on request"); }
                    wasConnected = false;
                    giveUp = Time.realtimeSinceStartup + 60f;
                    yield return new WaitForSecondsRealtime(0.5f);
                    continue;
                }
                if (!nm.IsListening)
                {
                    if (wasConnected || Time.realtimeSinceStartup > giveUp)
                    {
                        Debug.Log("[Bot] Partie terminée ou hôte introuvable, fermeture.");
                        Application.Quit();
                        yield break;
                    }
                    if (playOnline)
                    {
                        yield return PlayOnlineRoutine();
                        if (nm.IsConnectedClient) continue;
                        Debug.Log($"[Bot] Online play stopped: {_menuStatusText.text}");
                        Application.Quit();
                        yield break;
                    }
                    if (transport != null) transport.SetConnectionData(target.Address, target.Port);
                    yield return PrepareJoin(nm, target);
                    nm.StartClient();
                    Debug.Log($"[Bot] Connexion à {target}…");
                    float until = Time.realtimeSinceStartup + 5f;
                    while (Time.realtimeSinceStartup < until && !nm.IsConnectedClient) yield return null;
                    if (!nm.IsConnectedClient && !string.IsNullOrEmpty(nm.DisconnectReason)) Debug.Log($"[Bot] Refusé par l'hôte : {nm.DisconnectReason}");
                    if (!nm.IsConnectedClient && nm.IsListening) nm.Shutdown();
                    yield return new WaitForSecondsRealtime(1f);
                }
                else
                {
                    if (nm.IsConnectedClient) wasConnected = true;
                    Breachline.Testing.BotDiagnostics.LogMatch();
                    var bot = NetworkPlayerController2D.Local;
                    if (bot != null && !bot.IsReady.Value && MatchManager2v2.Instance != null && MatchManager2v2.Instance.InWaitingRoom
                        && !Breachline.Testing.BotDiagnostics.ShouldNotBeReady())
                        bot.SetReadyServerRpc(true);
                    yield return new WaitForSecondsRealtime(1f);
                }
            }
        }

        private void OnApplicationQuit()
        {
            VextBotLauncher.StopAll();
        }

        private void OnEnable()
        {
            VextBridge.OnProfileUpdated += RefreshVextBadge;
            if (MatchManager2v2.Instance != null)
            {
                MatchManager2v2.Instance.OnDraftOffered += RefreshDraftCards;
            }
        }

        private void OnDisable()
        {
            VextBridge.OnProfileUpdated -= RefreshVextBadge;
            if (MatchManager2v2.Instance != null)
            {
                MatchManager2v2.Instance.OnDraftOffered -= RefreshDraftCards;
            }
        }

        private void Update()
        {
            ApplyScalerForAspect();

            // Amis / groupes Vext rafraîchis régulièrement (statuts en direct)
            if (VextBridge.Config.HasAuth && !VextBridge.Config.IsBot && Time.unscaledTime >= _nextSocialRefresh)
            {
                _nextSocialRefresh = Time.unscaledTime + 20f;
                _ = VextBridge.FetchSocialAsync();
            }

            var nm = NetworkManager.Singleton;
            // While a connection is being attempted, the menu stays: it shows the progress and the cancel button
            bool isConnected = nm != null && nm.IsListening && (nm.IsServer || nm.IsConnectedClient);

            _menuPanel.SetActive(!isConnected);
            _hudPanel.SetActive(isConnected);

            if (!isConnected)
            {
                string refusal = _wasConnected && nm != null ? RefusalMessage(nm.DisconnectReason) : null;
                if (refusal != null) SetMenuStatus(refusal);
                _wasConnected = false;
                _draftPanel.SetActive(false);
                _matchOverPanel.SetActive(false);
                _reportedResult = false;
                _lastRoundSeen = -1;
                if (_bannerGroup != null) _bannerGroup.alpha = 0f;
                return;
            }

            _wasConnected = true;
            var mgr = MatchManager2v2.Instance;
            if (mgr == null) return;

            int secs = mgr.RoundSecondsLeft.Value;
            string clock = mgr.Phase.Value == MatchPhase.PlayingRound
                ? $"   <color=#{(secs <= 10 ? "FF5A4F" : "C9D1DE")}>{secs / 60}:{secs % 60:00}</color>"
                : string.Empty;
            // Joueurs en vie de chaque équipe (■ vivant, □ mort)
            int alive0 = 0, dead0 = 0, alive1 = 0, dead1 = 0;
            foreach (var pl in NetworkPlayerController2D.AllPlayers)
            {
                if (pl == null) continue;
                if (pl.TeamId.Value == 0) { if (pl.IsAlive.Value) alive0++; else dead0++; }
                else { if (pl.IsAlive.Value) alive1++; else dead1++; }
            }
            string pips0 = $"<size=13><color=#5AA9FF>{new string('■', alive0)}</color><color=#33425A>{new string('□', dead0)}</color></size>";
            string pips1 = $"<size=13><color=#33425A>{new string('□', dead1)}</color><color=#FF6B6B>{new string('■', alive1)}</color></size>";
            _scoreText.text = $"{pips0}   <color=#5AA9FF><b>{mgr.Team0Score.Value}</b></color>   <size=13><color=#7D8799>MANCHE {mgr.CurrentRound.Value}</color></size>{clock}   <color=#FF6B6B><b>{mgr.Team1Score.Value}</b></color>   {pips1}";
            _phaseText.text = mgr.Phase.Value == MatchPhase.PlayingRound ? RoundStatus(mgr, NetworkPlayerController2D.Local) : PhaseLabel(mgr.Phase.Value);
            _phaseText.transform.parent.gameObject.SetActive(_phaseText.text.Length > 0);

            string presenceKey = $"{mgr.Phase.Value}:{mgr.CurrentRound.Value}:{mgr.Team0Score.Value}-{mgr.Team1Score.Value}";
            if (presenceKey != _lastPresenceKey)
            {
                _lastPresenceKey = presenceKey;
                string details = mgr.Phase.Value == MatchPhase.WaitingForPlayers
                    ? "En attente de joueurs"
                    : $"Round {mgr.CurrentRound.Value} • {mgr.Team0Score.Value}-{mgr.Team1Score.Value}";
                VextBridge.SendRichPresence(mgr.Phase.Value.ToString(), details, nm.ConnectedClientsList.Count, 4);
            }

            var localPlayer = FindLocalPlayer();
            UpdateBanner(mgr, localPlayer);
            UpdateBuyMenu(mgr, localPlayer);
            if (localPlayer != null)
            {
                var weapon = localPlayer.GetComponent<NetworkWeapon2D>();
                string weaponName = weapon != null ? weapon.CurrentWeapon.Name : "VX-4 Carbine";
                if (weapon != null)
                {
                    int ammo = weapon.Ammo.Value, mag = weapon.CurrentWeapon.MagSize;
                    string ammoTxt = weapon.IsReloading ? "<color=#F5C542>RECHARGE…</color>"
                        : ammo < 0 ? $"{mag}/{mag}"
                        : $"<color=#{(ammo == 0 ? "FF5A4F" : ammo <= mag / 4 ? "F5B041" : "E6EBF2")}>{ammo}/{mag}</color>";
                    weaponName += $" <b>{ammoTxt}</b>";
                    string gear = GearCatalog.Describe(weapon.GearMask.Value);
                    if (gear.Length > 0) weaponName += $" <size=12><color=#9AA4B5>[{gear}]</color></size>";
                    if (weapon.HasArmor) weaponName += "  <color=#8FC7FF>ARMURE</color>";
                }
                string pName = localPlayer.PlayerName.Value.ToString();
                float hpRatio = localPlayer.Health.Value / (float)Mathf.Max(1, localPlayer.MaxHealth);
                string hpHex = hpRatio > 0.6f ? "4DD98C" : hpRatio > 0.3f ? "F5B041" : "FF5A4F";
                int credits = weapon != null ? weapon.Credits.Value : 0;
                string slot = weapon != null ? (weapon.HoldingPrimary ? " [1]" : " [2]") : "";
                string utils = "";
                if (weapon != null)
                    for (int k = 0; k < UtilityCatalog.Count; k++)
                        if (weapon.HasUtility((UtilityKind)k)) utils += $"  <color=#9FD8FF>{Binds.KeyName(Binds.Get(BindAction.Smoke + k))}</color> {UtilityCatalog.Names[k]}";
                _hpText.text = $"{pName}  |  <color=#{hpHex}><b>PV : {localPlayer.Health.Value}</b></color>  |  {weaponName}{slot}{(utils.Length > 0 ? "  |" + utils : "")}  |  <color=#F5C542><b>{credits} or</b></color>";
            }

            bool showDraft = mgr.Phase.Value == MatchPhase.CardDraft
                             && localPlayer != null
                             && localPlayer.TeamId.Value == mgr.ClientDraftTeam;

            if (VextBridge.Config.IsBot)
            {
                // Le bot choisit une carte au hasard sans afficher le draft
                if (showDraft && !_botPickedThisDraft && mgr.ClientOfferedCardIds.Length > 0)
                {
                    _botPickedThisDraft = true;
                    mgr.SubmitCardPickServerRpc(mgr.ClientOfferedCardIds[Random.Range(0, mgr.ClientOfferedCardIds.Length)]);
                }
                if (!showDraft) _botPickedThisDraft = false;
                showDraft = false;
            }

            if (_addBotBtn != null)
            {
                _addBotBtn.SetActive(nm.IsServer && !VextBridge.Config.IsBot
                    && mgr.Phase.Value == MatchPhase.WaitingForPlayers);
            }

            if (showDraft && !_draftPanel.activeSelf)
            {
                RefreshDraftCards();
            }
            _draftPanel.SetActive(showDraft);

            bool isOver = mgr.Phase.Value == MatchPhase.MatchOver;
            _matchOverPanel.SetActive(isOver);
            if (!isOver) _reportedResult = false;
            _replayBtn.SetActive(!mgr.HasWaitingRoom.Value);
            if (isOver)
            {
                bool blueWins = mgr.Team0Score.Value > mgr.Team1Score.Value;
                string teamLine = blueWins ? "L'équipe <color=#5AA9FF>BLEUE</color> remporte la partie" : "L'équipe <color=#FF6B6B>ROUGE</color> remporte la partie";
                string headline = "FIN DE PARTIE";
                string headColor = "FFFFFF";
                if (localPlayer != null)
                {
                    bool iWon = (localPlayer.TeamId.Value == 0) == blueWins;
                    headline = iWon ? "VICTOIRE" : "DÉFAITE";
                    headColor = iWon ? "73F29A" : "FF6B6B";
                }
                _matchOverText.text = $"<size=52><b><color=#{headColor}>{headline}</color></b></size>\n{teamLine}\n<size=26><color=#5AA9FF>{mgr.Team0Score.Value}</color>  —  <color=#FF6B6B>{mgr.Team1Score.Value}</color></size>";
                if (mgr.HasWaitingRoom.Value) _matchOverText.text += $"\n<size=15>Retour en salle d'attente dans {mgr.RematchSecondsLeft.Value} s</size>";

                // A dedicated server reports the results of its players itself
                if (!_reportedResult && localPlayer != null && !mgr.HasWaitingRoom.Value)
                {
                    _reportedResult = true;
                    bool onBlue = localPlayer.TeamId.Value == 0;
                    int teamScore = onBlue ? mgr.Team0Score.Value : mgr.Team1Score.Value;
                    int opponentScore = onBlue ? mgr.Team1Score.Value : mgr.Team0Score.Value;
                    bool? won = teamScore == opponentScore ? (bool?)null : teamScore > opponentScore;
                    _ = VextBridge.ReportMatchResultAsync(won, teamScore, opponentScore);
                }
            }
        }

        private static Color RarityColor(CardRarity rarity)
        {
            switch (rarity)
            {
                case CardRarity.Epic: return new Color(0.72f, 0.42f, 1f);
                case CardRarity.Rare: return new Color(0.30f, 0.62f, 1f);
                default: return new Color(0.62f, 0.68f, 0.76f);
            }
        }

        /// <summary>Pendant la manche : compte à rebours de préparation, puis état des sites.</summary>
        private static string RoundStatus(MatchManager2v2 mgr, NetworkPlayerController2D local)
        {
            bool atk = local != null && mgr.IsAttacker(local.TeamId.Value);
            string role = local == null ? "" : atk ? "<color=#FF9A4F>ATTAQUE</color>   ·   " : "<color=#5AA9FF>DÉFENSE</color>   ·   ";
            if (mgr.Bomb.Value == MatchManager2v2.BombPhase.Planted)
            {
                int bl = mgr.BombSecondsLeft.Value;
                string goal = atk ? "protégez-la" : "désamorcez-la (G maintenu, 7 s)";
                return $"{role}<color=#FF5A4F><b>CHARGE POSÉE sur {mgr.BombSite.Value} — {bl}s</b></color>   ·   {goal}";
            }
            if (mgr.PrepSecondsLeft.Value > 0)
                return $"<color=#F5A00A>Phase d'achat — départ dans {mgr.PrepSecondsLeft.Value}s</color>   ·   {Binds.KeyName(Binds.Get(BindAction.Shop))} : boutique   ·   {Binds.KeyName(Binds.Get(BindAction.Rebuy))} : racheter";
            if (!mgr.SitesOpen)
                return $"{role}<color=#C9D1DE>Pose possible dans {mgr.SitesLockedFor.Value}s</color>";
            return atk ? $"{role}posez la charge sur A ou B" : $"{role}tenez A et B";
        }

        /// <summary>Code of the online room hosted by this machine: the menu that announced it closes as soon as hosting starts.</summary>
        private static string _hostedRoomCode = string.Empty;

        private static string PhaseLabel(MatchPhase phase)
        {
            switch (phase)
            {
                case MatchPhase.WaitingForPlayers:
                    return string.IsNullOrEmpty(_hostedRoomCode)
                        ? "En attente de joueurs…"
                        : $"En attente de joueurs…   ·   Code du salon : <color=#F5A00A><b>{_hostedRoomCode}</b></color> (copié)";
                case MatchPhase.CardDraft: return "Draft Overclock — l'équipe perdante choisit une carte";
                case MatchPhase.MatchOver: return "Fin de partie";
                default: return string.Empty;
            }
        }

        private NetworkPlayerController2D FindLocalPlayer()
        {
            var nm = NetworkManager.Singleton;
            if (nm == null || nm.LocalClient == null || nm.LocalClient.PlayerObject == null) return null;
            return nm.LocalClient.PlayerObject.GetComponent<NetworkPlayerController2D>();
        }

        private void RefreshVextBadge()
        {
            if (_vextBadgeText == null) return;
            if (VextBridge.Config.HasAuth)
            {
                string uname = !string.IsNullOrEmpty(VextBridge.Config.Username) ? VextBridge.Config.Username : "Connecté";
                int onlineCount = 0;
                foreach (var f in VextBridge.Friends)
                {
                    if (f.status == "online" || f.status == "in-game") onlineCount++;
                }
                _vextBadgeText.text = $"VEXT: {uname}   |   Amis: {VextBridge.Friends.Count} ({onlineCount} en ligne)   |   Groupes: {VextBridge.Groups.Count}";
                if (_vextLoginBox != null) _vextLoginBox.SetActive(false);
                RebuildFriendsList();
            }
            else
            {
                _vextBadgeText.text = "VEXT: Non connecté (Mode Invité ou Connexion ci-dessous)";
                if (_vextLoginBox != null) _vextLoginBox.SetActive(true);
            }
        }

        private async void OnVextLoginClicked()
        {
            if (_vextEmailInput == null || _vextPasswordInput == null) return;
            _vextBadgeText.text = "VEXT: Connexion en cours...";
            bool ok = await VextBridge.LoginWithVextAsync(_vextEmailInput.text.Trim(), _vextPasswordInput.text);
            if (!ok && _vextBadgeText != null)
            {
                _vextBadgeText.text = "VEXT: Échec de connexion (vérifiez vos identifiants)";
            }
        }

        private void CycleWeapon()
        {
            _selectedWeaponIdx = (_selectedWeaponIdx + 1) % WeaponCatalog.All.Count;
            PlayerPrefs.SetInt("vext_weapon_idx", _selectedWeaponIdx);
            if (_weaponLabel != null)
            {
                _weaponLabel.text = $"ARME: {WeaponCatalog.GetByIndex(_selectedWeaponIdx).Name}";
            }
        }

        private void CycleSkin()
        {
            _selectedSkinIdx = (_selectedSkinIdx + 1) % OperatorSkins.All.Count;
            PlayerPrefs.SetInt("vext_skin_idx", _selectedSkinIdx);
            var skin = OperatorSkins.GetByIndex(_selectedSkinIdx);
            if (_skinLabel != null)
            {
                _skinLabel.text = $"OPÉRATEUR : {skin.Name.ToUpper()}  ▸";
            }
            if (_skinSwatch != null)
            {
                _skinSwatch.color = skin.Team0Tint;
            }
        }

        private void SelectBotSize(int size)
        {
            _selectedBotSize = size;
            if (_playMainLabel != null)
            {
                _playMainLabel.text = $"CONTRE DES BOTS  ({size} v {size})";
            }
        }

        private void SetRightStage(int tab)
        {
            if (_missionStage != null) _missionStage.SetActive(tab == 0);
            if (_lanStage != null) _lanStage.SetActive(tab == 1);
            if (_vextStage != null) _vextStage.SetActive(tab == 2);
        }

        private void OnHostClicked() => StartHosting(true);

        /// <summary>Starts hosting; a public room code is only requested for online play, never for a match against bots.</summary>
        private async void StartHosting(bool publishRoom)
        {
            var nm = NetworkManager.Singleton;
            if (nm == null) return;
            StopJoining();
            while (nm.ShutdownInProgress) await System.Threading.Tasks.Task.Yield();
            var transport = nm.GetComponent<UnityTransport>();
            if (transport != null) transport.SetConnectionData("0.0.0.0", VextBridge.Config.Port);
            _hostedRoomCode = string.Empty;
            Breachline.Game.HostConnectionGate.Install(nm);
            nm.StartHost();
            if (!publishRoom) return;
            SetMenuStatus("Création du salon en ligne…");
            var room = await VextBridge.CreateOnlineRoomAsync(VextBridge.Config.Port);
            if (room != null && !string.IsNullOrEmpty(room.code))
            {
                _hostedRoomCode = room.code;
                GUIUtility.systemCopyBuffer = room.code;
                SetMenuStatus($"Salon prêt : {room.code} (copié dans le presse-papiers)");
            }
            else
            {
                SetMenuStatus($"Hébergé en LAN sur le port {VextBridge.Config.Port}");
            }
        }

        private async void OnJoinClicked()
        {
            string raw = string.IsNullOrWhiteSpace(_ipInput.text) ? "127.0.0.1" : _ipInput.text.Trim();
            if (!raw.Contains('.') && !raw.Contains(':') && raw.Length == 6)
            {
                SetMenuStatus($"Recherche du salon {raw.ToUpperInvariant()}…");
                var room = await VextBridge.ResolveOnlineRoomAsync(raw);
                if (room == null || string.IsNullOrEmpty(room.hostIp))
                {
                    SetMenuStatus($"Salon {raw.ToUpperInvariant()} introuvable ou expiré");
                    return;
                }
                JoinAddress(new NetworkEndpoint(room.hostIp, NetworkEndpoint.PortOrDefault(room.port)), 1);
                return;
            }
            if (!NetworkEndpoint.TryParse(raw, VextBridge.Config.Port, out NetworkEndpoint endpoint))
            {
                SetMenuStatus("Adresse invalide. Exemple : 192.168.1.20 ou 192.168.1.20:7777");
                return;
            }
            JoinAddress(endpoint, 1);
        }

        /// <summary>Joins the official server; a second click cancels the search.</summary>
        private void OnPlayOnlineClicked()
        {
            if (_searchingOnline)
            {
                StopJoining();
                SetMenuStatus("Recherche annulée.");
                return;
            }
            if (!VextBridge.CanRequestJoinTicket)
            {
                SetMenuStatus("Connectez-vous à Vext pour jouer en ligne.");
                SetRightStage(2);
                return;
            }
            StopJoining();
            SetSearching(true);
            _joinRoutine = StartCoroutine(PlayOnlineRoutine());
        }

        private void StopJoining()
        {
            if (_joinRoutine != null) StopCoroutine(_joinRoutine);
            _joinRoutine = null;
            SetSearching(false);
            var nm = NetworkManager.Singleton;
            if (nm != null && nm.IsListening && !nm.IsConnectedClient) nm.Shutdown();
        }

        private void SetSearching(bool searching)
        {
            _searchingOnline = searching;
            if (_onlineLabel != null) _onlineLabel.text = searching ? "ANNULER" : "JOUER EN LIGNE";
        }

        /// <summary>Finds the official server through Vext and joins it, again and again while the problem can go away.</summary>
        private IEnumerator PlayOnlineRoutine()
        {
            var nm = NetworkManager.Singleton;
            var transport = nm != null ? nm.GetComponent<UnityTransport>() : null;
            if (transport == null) { SetSearching(false); yield break; }
            float giveUp = Time.realtimeSinceStartup + OnlinePlay.GiveUpAfterSeconds;
            for (int attempt = 1; ; attempt++)
            {
                SetMenuStatus("Recherche du serveur officiel…");
                if (nm.IsListening) nm.Shutdown();
                while (nm.ShutdownInProgress) yield return null;
                var search = VextBridge.FetchServersAsync();
                while (!search.IsCompleted) yield return null;
                var problem = OnlinePlay.Choose(search.IsFaulted ? null : search.Result, Breachline.Game.HostConnectionGate.ProtocolVersion, out NetworkEndpoint endpoint);
                if (problem == OnlineProblem.None)
                {
                    SetMenuStatus("Connexion au serveur officiel…");
                    transport.SetConnectionData(endpoint.Address, endpoint.Port);
                    _hostedRoomCode = string.Empty;
                    yield return PrepareJoin(nm, endpoint);
                    if (nm.NetworkConfig.ConnectionData.Length == 0)
                    {
                        problem = VextBridge.LastTicketStatus == 401 ? OnlineProblem.SessionExpired : OnlineProblem.AccountCheckUnavailable;
                    }
                    else
                    {
                        nm.StartClient();
                        float until = Time.realtimeSinceStartup + 6f;
                        while (Time.realtimeSinceStartup < until && !nm.IsConnectedClient && nm.IsListening) yield return null;
                        if (nm.IsConnectedClient)
                        {
                            SetMenuStatus("");
                            SetSearching(false);
                            _joinRoutine = null;
                            yield break;
                        }
                        string reason = nm.DisconnectReason;
                        if (nm.IsListening) nm.Shutdown();
                        var cause = OnlinePlay.FromRefusal(reason);
                        if (cause == null)
                        {
                            EndSearch(RefusalMessage(reason));
                            yield break;
                        }
                        problem = cause.Value;
                    }
                }
                string message = OnlinePlay.Message(problem);
                Debug.Log($"[Online] Attempt {attempt}: {problem}");
                if (!OnlinePlay.CanRetry(problem) || Time.realtimeSinceStartup > giveUp)
                {
                    EndSearch(message);
                    yield break;
                }
                for (int left = OnlinePlay.RetryDelay(problem, attempt); left > 0; left--)
                {
                    SetMenuStatus($"{message}\nNouvel essai dans {left} s");
                    yield return new WaitForSecondsRealtime(1f);
                }
            }
        }

        private void EndSearch(string message)
        {
            SetMenuStatus(message);
            SetSearching(false);
            _joinRoutine = null;
        }

        private IEnumerator RestartMatchRoutine()
        {
            NetworkManager.Singleton?.Shutdown();
            yield return null;
            yield return null;
            StartBotMatch(_selectedBotSize);
        }

        private void JoinAddress(NetworkEndpoint endpoint, int attempts)
        {
            StopJoining();
            _joinRoutine = StartCoroutine(JoinRoutine(endpoint, attempts));
        }

        private IEnumerator JoinRoutine(NetworkEndpoint endpoint, int attempts)
        {
            var nm = NetworkManager.Singleton;
            if (nm == null) yield break;
            var transport = nm.GetComponent<UnityTransport>();
            for (int i = 1; i <= attempts; i++)
            {
                SetMenuStatus(attempts > 1 ? $"Connexion à {endpoint}… (essai {i}/{attempts})" : $"Connexion à {endpoint}…");
                if (nm.IsListening) nm.Shutdown();
                yield return null;
                if (transport != null) transport.SetConnectionData(endpoint.Address, endpoint.Port);
                _hostedRoomCode = string.Empty;
                yield return PrepareJoin(nm, endpoint);
                nm.StartClient();
                float until = Time.realtimeSinceStartup + 5f;
                while (Time.realtimeSinceStartup < until && !nm.IsConnectedClient) yield return null;
                if (nm.IsConnectedClient)
                {
                    SetMenuStatus("");
                    _joinRoutine = null;
                    yield break;
                }
                string refusal = RefusalMessage(nm.DisconnectReason);
                if (refusal != null)
                {
                    if (nm.IsListening) nm.Shutdown();
                    SetMenuStatus(refusal);
                    _joinRoutine = null;
                    yield break;
                }
                if (nm.IsListening) nm.Shutdown();
                yield return new WaitForSecondsRealtime(1.5f);
            }
            SetMenuStatus($"Impossible de rejoindre {endpoint} (aucune partie hébergée ?)");
            _joinRoutine = null;
        }

        /// <summary>
        /// Attaches a one-time Vext ticket when the player is signed in. A dedicated server requires it; a player's
        /// host ignores it, so a failure here never prevents joining a friend.
        /// </summary>
        private static IEnumerator PrepareJoin(NetworkManager nm, NetworkEndpoint endpoint)
        {
            Breachline.Game.HostConnectionGate.EnableApproval(nm);
            nm.NetworkConfig.ConnectionData = System.Array.Empty<byte>();
            if (!VextBridge.CanRequestJoinTicket) yield break;
            var request = VextBridge.RequestJoinTicketAsync(endpoint.ToString());
            while (!request.IsCompleted) yield return null;
            if (request.Status == System.Threading.Tasks.TaskStatus.RanToCompletion && !string.IsNullOrEmpty(request.Result))
                nm.NetworkConfig.ConnectionData = System.Text.Encoding.ASCII.GetBytes(request.Result);
        }

        /// <summary>Text for a refusal that retrying cannot fix, or null.</summary>
        private static string RefusalMessage(string reason)
        {
            switch (reason)
            {
                case Breachline.Game.HostConnectionGate.RoomFullReason:
                    return "Salon complet : impossible de rejoindre cette partie.";
                case Breachline.Game.HostConnectionGate.NotSignedInReason:
                    return "Ce serveur demande un compte Vext : connectez-vous, puis réessayez.";
                case Breachline.Game.HostConnectionGate.AlreadyConnectedReason:
                    return "Votre compte Vext est déjà connecté à ce serveur. Réessayez dans 30 secondes.";
                case Breachline.Game.HostConnectionGate.ReplacedReason:
                    return "Votre compte Vext a rejoint ce serveur depuis un autre jeu : cette connexion a été fermée.";
                case Breachline.Game.HostConnectionGate.CheckUnavailableReason:
                    return "Vérification du compte Vext impossible. Réessayez dans un instant.";
                default: return null;
            }
        }

        private bool _wasConnected;

        private void SetMenuStatus(string msg)
        {
            if (_menuStatusText != null) _menuStatusText.text = msg;
        }

        /// <summary>Partie contre des bots serveur (3v3, 4v4, 5v5). Utilisé aussi par l'auto-test.</summary>
        public void StartBotMatch(int teamSize = 0)
        {
            if (teamSize <= 0) teamSize = VextBridge.Config.TeamSize > 0 ? VextBridge.Config.TeamSize : 3;
            MatchManager2v2.RequestedBotTeamSize = Mathf.Clamp(teamSize, 1, 5);
            StartHosting(false);
        }

        /// <summary>Héberge une partie et y fait entrer un bot.</summary>
        private void OnPlayWithBotClicked()
        {
            StartHosting(false);
            VextBotLauncher.SpawnJoiningBot("127.0.0.1");
        }

        /// <summary>Le bot héberge, puis on le rejoint.</summary>
        private void OnJoinBotClicked()
        {
            if (!VextBotLauncher.SpawnHostBot())
            {
                SetMenuStatus("Impossible de lancer le bot.");
                return;
            }
            JoinAddress(new NetworkEndpoint("127.0.0.1", VextBridge.Config.Port), 8);
        }

        private void RebuildFriendsList()
        {
            if (_friendsList == null) return;
            for (int i = _friendsList.childCount - 1; i >= 0; i--) Destroy(_friendsList.GetChild(i).gameObject);

            if (VextBridge.Friends.Count == 0)
            {
                string msg = VextBridge.Config.HasAuth ? "Aucun ami Vext pour l'instant" : "Lance le jeu depuis Vext pour voir tes amis";
                CreateText(_friendsList, "NoFriends", msg, 13, TextAnchor.MiddleCenter, new Color(0.6f, 0.65f, 0.75f))
                    .rectTransform.sizeDelta = new Vector2(560, 24);
                return;
            }
            foreach (var f in VextBridge.Friends)
            {
                string state = f.status == "in-game"
                    ? "En jeu" + (string.IsNullOrEmpty(f.current_game) ? "" : " · " + f.current_game)
                    : f.status == "online" ? "En ligne" : "Hors ligne";
                Color c = f.status == "in-game" ? new Color(0.45f, 0.75f, 1f)
                        : f.status == "online" ? new Color(0.35f, 0.85f, 0.55f)
                        : new Color(0.55f, 0.58f, 0.65f);
                var row = new GameObject("Friend_" + f.username, typeof(RectTransform), typeof(HorizontalLayoutGroup));
                row.transform.SetParent(_friendsList, false);
                row.GetComponent<RectTransform>().sizeDelta = new Vector2(560, 30);
                var hlg = row.GetComponent<HorizontalLayoutGroup>();
                hlg.spacing = 8;
                hlg.childAlignment = TextAnchor.MiddleCenter;
                hlg.childControlWidth = false;
                hlg.childControlHeight = false;
                var label = CreateText(row.transform, "Name", $"{f.username}  —  {state}", 14, TextAnchor.MiddleLeft, c);
                label.rectTransform.sizeDelta = new Vector2(f.is_bot ? 300 : 540, 30);
                if (f.is_bot)
                {
                    CreateButton(row.transform, "InviteBot", "INVITER", new Vector2(110, 28), new Color(0.145f, 0.388f, 0.922f), OnPlayWithBotClicked)
                        .GetComponentInChildren<Text>().fontSize = 13;
                    CreateButton(row.transform, "JoinBot", "REJOINDRE", new Vector2(120, 28), new Color(0.20f, 0.255f, 0.333f), OnJoinBotClicked)
                        .GetComponentInChildren<Text>().fontSize = 13;
                }
            }
        }

        private void RefreshDraftCards()
        {
            if (_cardsContainer == null || MatchManager2v2.Instance == null) return;

            for (int i = _cardsContainer.childCount - 1; i >= 0; i--)
            {
                Destroy(_cardsContainer.GetChild(i).gameObject);
            }

            foreach (string cardId in MatchManager2v2.Instance.ClientOfferedCardIds)
            {
                var card = OverclockCardCatalog.GetById(cardId);
                if (card == null) continue;

                Color accent = RarityColor(card.Rarity);
                string rarityLabel = card.Rarity == CardRarity.Epic ? "ÉPIQUE" : card.Rarity == CardRarity.Rare ? "RARE" : "COMMUNE";
                string hex = ColorUtility.ToHtmlStringRGB(accent);
                var btnObj = CreateButton(_cardsContainer, $"Card_{card.Id}",
                    $"<size=12><color=#{hex}>{rarityLabel}</color></size>\n\n<size=19><b>{card.Title}</b></size>\n\n{card.Description}",
                    new Vector2(220, 260), new Color(0.10f, 0.125f, 0.17f, 0.98f),
                    () =>
                    {
                        MatchManager2v2.Instance?.SubmitCardPickServerRpc(card.Id);
                        Breachline.Audio.Sfx.PlayUi(Breachline.Audio.SfxId.CardPick, 0.8f);
                        _draftPanel.SetActive(false);
                    });
                var label = btnObj.GetComponentInChildren<Text>();
                label.fontSize = 15;
                label.supportRichText = true;
                label.color = new Color(0.86f, 0.9f, 0.96f);
                // Liseré et bandeau supérieur à la couleur de la rareté
                var outline = btnObj.AddComponent<Outline>();
                outline.effectColor = accent;
                outline.effectDistance = new Vector2(3f, -3f);
                var band = new GameObject("RarityBand", typeof(RectTransform), typeof(Image));
                band.transform.SetParent(btnObj.transform, false);
                var bandRt = band.GetComponent<RectTransform>();
                bandRt.anchorMin = new Vector2(0f, 1f);
                bandRt.anchorMax = new Vector2(1f, 1f);
                bandRt.pivot = new Vector2(0.5f, 1f);
                bandRt.sizeDelta = new Vector2(0f, 8f);
                bandRt.anchoredPosition = Vector2.zero;
                var bandImg = band.GetComponent<Image>();
                bandImg.color = accent;
                bandImg.raycastTarget = false;
            }
        }

        private static void EnsureEventSystem()
        {
            if (FindFirstObjectByType<EventSystem>() != null) return;
            var es = new GameObject("EventSystem", typeof(EventSystem), typeof(InputSystemUIInputModule));
            var module = es.GetComponent<InputSystemUIInputModule>();
            if (module.actionsAsset == null) module.AssignDefaultActions();
            DontDestroyOnLoad(es);
            Debug.Log($"[BreachlineUI] EventSystem créé (actions: {(module.actionsAsset != null ? module.actionsAsset.name : "aucune")}, souris: {(UnityEngine.InputSystem.Mouse.current != null)})");
        }

        // ---- Filet de sécurité pour les clics ----
        // Si le module d'entrée UI ne transmet pas le clic (cas observé sur certains PC),
        // on fait nous-mêmes le raycast UI au relâchement du bouton gauche.
        private static int _clickHandledFrame = -1;
        /// <summary>Un bouton d'un autre menu a déjà traité le clic (évite le double déclenchement du filet de sécurité).</summary>
        public static void NoteClick() => _clickHandledFrame = Time.frameCount;
        /// <summary>Boutique affichée (curseur visible, pas de tir).</summary>
        public static bool ShopVisible;
        private bool _pressStarted;

        private void LateUpdate()
        {
            var mouse = UnityEngine.InputSystem.Mouse.current;
            bool down = (mouse != null && mouse.leftButton.wasPressedThisFrame) || Input.GetMouseButtonDown(0);
            bool up = (mouse != null && mouse.leftButton.wasReleasedThisFrame) || Input.GetMouseButtonUp(0);
            if (down) _pressStarted = true;
            if (!up || !_pressStarted) return;
            _pressStarted = false;
            if (_clickHandledFrame == Time.frameCount) return; // le module UI a déjà géré ce clic

            var es = EventSystem.current;
            if (es == null) return;
            Vector2 pos = mouse != null ? mouse.position.ReadValue() : (Vector2)Input.mousePosition;
            var data = new PointerEventData(es) { position = pos };
            var hits = new System.Collections.Generic.List<RaycastResult>();
            es.RaycastAll(data, hits);
            foreach (var hit in hits)
            {
                var input = hit.gameObject.GetComponentInParent<InputField>();
                if (input != null && input.interactable)
                {
                    es.SetSelectedGameObject(input.gameObject);
                    input.ActivateInputField();
                    return;
                }
                var btn = hit.gameObject.GetComponentInParent<Button>();
                if (btn != null && btn.interactable && btn.gameObject.activeInHierarchy)
                {
                    Debug.Log($"[BreachlineUI] Clic de secours sur {btn.name}");
                    btn.onClick.Invoke();
                    return;
                }
            }
            Debug.Log($"[BreachlineUI] Clic sans bouton à {pos} ({hits.Count} cibles, première: {(hits.Count > 0 ? hits[0].gameObject.name : "-")})");
        }

        private CanvasScaler _scaler;
        private int _layoutMode = -1; // -1 inconnu, 0 paysage, 1 portrait

        /// <summary>Paysage : référence 1280x720. Portrait (écran vertical) : 720x1280, sinon l'interface devient minuscule.</summary>
        private void ApplyScalerForAspect()
        {
            if (_scaler == null) return;
            bool portrait = Screen.height > Screen.width;
            int mode = portrait ? 1 : 0;
            if (mode == _layoutMode) return;
            _layoutMode = mode;
            _scaler.referenceResolution = portrait ? new Vector2(720, 1280) : new Vector2(1280, 720);
            if (_menuWrap != null) _menuWrap.transform.localScale = Vector3.one * (portrait ? 0.78f : 1f);
            // Écran vertical : le profil passe sous le bloc « Jouer » au lieu d'être à côté
            if (_profileCol != null && _menuRow != null && _menuWrap != null)
                _profileCol.SetParent(portrait ? _menuWrap.transform : _menuRow, false);
        }

        private void BuildCanvas()
        {
            var canvasObj = new GameObject("BreachlineCanvas", typeof(Canvas), typeof(CanvasScaler), typeof(GraphicRaycaster));
            canvasObj.transform.SetParent(transform, false);
            _canvas = canvasObj.GetComponent<Canvas>();
            _canvas.renderMode = RenderMode.ScreenSpaceOverlay;

            _scaler = canvasObj.GetComponent<CanvasScaler>();
            _scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            // « Expand » : la zone de référence tient toujours entière à l'écran
            _scaler.screenMatchMode = CanvasScaler.ScreenMatchMode.Expand;
            ApplyScalerForAspect();

            // 1. Menu Panel (Identité tactique AAA asymétrique)
            _menuPanel = CreatePanel(_canvas.transform, "MenuPanel", new Color(0.024f, 0.035f, 0.059f, 0.99f));
            var accent = CreateRect(_menuPanel.transform, "Accent", new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0, -1.5f), new Vector2(0, 3));
            accent.gameObject.AddComponent<Image>().color = new Color(0.96f, 0.62f, 0.04f, 0.95f);

            // Top Bar (48px)
            var topHeader = CreateRect(_menuPanel.transform, "MenuTopBar", new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0, -27), new Vector2(0, 48));
            topHeader.gameObject.AddComponent<Image>().color = new Color(0.035f, 0.048f, 0.08f, 0.92f);
            var topDiv = CreateRect(topHeader, "TopBarDiv", new Vector2(0f, 0f), new Vector2(1f, 0f), Vector2.zero, new Vector2(0, 1));
            topDiv.gameObject.AddComponent<Image>().color = new Color(0.24f, 0.30f, 0.42f, 0.45f);
            var topLogo = CreateText(topHeader, "TopLogo", "<b>BREACHLINE</b> <color=#F59E0B>// OVERCLOCK</color>", 20, TextAnchor.MiddleLeft, new Color(0.96f, 0.97f, 1f));
            topLogo.supportRichText = true;
            topLogo.rectTransform.anchorMin = new Vector2(0f, 0f);
            topLogo.rectTransform.anchorMax = new Vector2(0.55f, 1f);
            topLogo.rectTransform.offsetMin = new Vector2(36, 0);
            topLogo.rectTransform.offsetMax = new Vector2(0, 0);

            _vextBadgeText = CreateText(topHeader, "VextBadge", "", 14, TextAnchor.MiddleRight, new Color(0.62f, 0.78f, 0.98f));
            _vextBadgeText.rectTransform.anchorMin = new Vector2(0.45f, 0f);
            _vextBadgeText.rectTransform.anchorMax = new Vector2(1f, 1f);
            _vextBadgeText.rectTransform.offsetMin = new Vector2(0, 0);
            _vextBadgeText.rectTransform.offsetMax = new Vector2(-180, 0);

            var vextToggleWrap = CreateRect(topHeader, "VextToggleWrap", new Vector2(1f, 0.5f), new Vector2(1f, 0.5f), new Vector2(-96, 0), new Vector2(140, 36));
            var vextDrawerBtn = CreateButton(vextToggleWrap, "VextDrawerBtn", "COMPTE VEXT", new Vector2(140, 36), new Color(0.14f, 0.20f, 0.30f), () =>
            {
                bool open = _vextStage != null && _vextStage.activeSelf;
                SetRightStage(open ? 0 : 2);
            });
            vextDrawerBtn.GetComponentInChildren<Text>().fontSize = 13;

            _menuWrap = CreateVerticalGroup(_menuPanel.transform, "MenuWrap", 12);
            var rowGo = new GameObject("MenuRow", typeof(RectTransform), typeof(HorizontalLayoutGroup), typeof(ContentSizeFitter));
            rowGo.transform.SetParent(_menuWrap.transform, false);
            var hl = rowGo.GetComponent<HorizontalLayoutGroup>();
            hl.spacing = 28; hl.childAlignment = TextAnchor.UpperCenter; hl.childControlWidth = false; hl.childControlHeight = false;
            var rcsf = rowGo.GetComponent<ContentSizeFitter>();
            rcsf.horizontalFit = ContentSizeFitter.FitMode.PreferredSize; rcsf.verticalFit = ContentSizeFitter.FitMode.PreferredSize;

            // --- Rail Gauche : Navigation & Lancement ---
            var menuCol = CreateVerticalGroup(rowGo.transform, "PlayCol", 10);
            menuCol.AddComponent<Image>().color = new Color(0.055f, 0.072f, 0.11f, 0.94f);
            var playBorder = menuCol.AddComponent<Outline>();
            playBorder.effectColor = new Color(0.22f, 0.28f, 0.38f, 0.50f);
            playBorder.effectDistance = new Vector2(1f, -1f);
            menuCol.GetComponent<VerticalLayoutGroup>().padding = new RectOffset(20, 20, 18, 18);
            var playLe = menuCol.AddComponent<LayoutElement>();
            playLe.preferredWidth = 380;

            var onlineBtn = CreateButton(menuCol.transform, "PlayOnlineBtn", "JOUER EN LIGNE", new Vector2(340, 52), new Color(0.145f, 0.388f, 0.922f), OnPlayOnlineClicked);
            _onlineLabel = onlineBtn.GetComponentInChildren<Text>();
            _onlineLabel.fontSize = 18;
            _onlineLabel.fontStyle = FontStyle.Bold;

            var playBtn = CreateButton(menuCol.transform, "PlayMainBtn", "CONTRE DES BOTS  (4 v 4)", new Vector2(340, 52), new Color(0.90f, 0.55f, 0.05f), () => StartBotMatch(_selectedBotSize));
            _playMainLabel = playBtn.GetComponentInChildren<Text>();
            _playMainLabel.fontSize = 18;
            _playMainLabel.fontStyle = FontStyle.Bold;

            var botRow = new GameObject("BotRow", typeof(RectTransform), typeof(HorizontalLayoutGroup));
            botRow.transform.SetParent(menuCol.transform, false);
            botRow.GetComponent<RectTransform>().sizeDelta = new Vector2(340, 36);
            var br = botRow.GetComponent<HorizontalLayoutGroup>();
            br.spacing = 8; br.childAlignment = TextAnchor.MiddleCenter; br.childControlWidth = false; br.childControlHeight = false;
            foreach (int size in new[] { 3, 4, 5 })
            {
                int n = size;
                CreateButton(botRow.transform, $"Bot{n}v{n}", $"{n} v {n}", new Vector2(108, 36), new Color(0.14f, 0.19f, 0.28f), () =>
                {
                    SelectBotSize(n);
                    StartBotMatch(n);
                });
            }

            Text levelLabel = null;
            string LevelText() => $"NIVEAU DES BOTS : {BotLevels.Names[(int)BotLevels.Selected]}  ▸";
            var levelBtn = CreateButton(menuCol.transform, "BotLevelBtn", LevelText(), new Vector2(340, 36), new Color(0.14f, 0.19f, 0.28f), () =>
            {
                BotLevels.Selected = (BotLevel)(((int)BotLevels.Selected + 1) % BotLevels.Names.Length);
                if (levelLabel != null) levelLabel.text = LevelText();
            });
            levelLabel = levelBtn.GetComponentInChildren<Text>();
            levelLabel.fontSize = 14;

            Text mapBtnLabel = null;
            var mapBtn = CreateButton(menuCol.transform, "MapBtn",
                ArenaLayout.SelectedMap == 1 ? "CARTE : MAISON (2 ÉTAGES)  ▸" : "CARTE : ARÈNE  ▸",
                new Vector2(340, 36), new Color(0.14f, 0.19f, 0.28f), () =>
                {
                    ArenaLayout.SelectedMap = ArenaLayout.SelectedMap == 0 ? 1 : 0;
                    if (mapBtnLabel != null)
                        mapBtnLabel.text = ArenaLayout.SelectedMap == 1 ? "CARTE : MAISON (2 ÉTAGES)  ▸" : "CARTE : ARÈNE  ▸";
                });
            mapBtnLabel = mapBtn.GetComponentInChildren<Text>();
            mapBtnLabel.fontSize = 14;

            var div1 = new GameObject("MenuDiv1", typeof(RectTransform), typeof(Image));
            div1.transform.SetParent(menuCol.transform, false);
            div1.GetComponent<RectTransform>().sizeDelta = new Vector2(340, 1);
            div1.GetComponent<Image>().color = new Color(1f, 1f, 1f, 0.08f);

            CreateButton(menuCol.transform, "LanTabBtn", "SALON PRIVÉ / ADRESSE IP  ▸", new Vector2(340, 40), new Color(0.12f, 0.17f, 0.25f), () =>
            {
                bool open = _lanStage != null && _lanStage.activeSelf;
                SetRightStage(open ? 0 : 1);
            });

            var currentSkin = OperatorSkins.GetByIndex(_selectedSkinIdx);
            var skinBtn = CreateButton(menuCol.transform, "SkinBtn",
                $"OPÉRATEUR : {currentSkin.Name.ToUpper()}  ▸",
                new Vector2(340, 40), new Color(0.12f, 0.17f, 0.25f), CycleSkin);
            _skinLabel = skinBtn.GetComponentInChildren<Text>();

            CreateButton(menuCol.transform, "SettingsBtn", "PARAMÈTRES", new Vector2(340, 40), new Color(0.12f, 0.17f, 0.25f), () => SettingsMenu.Instance?.OpenSettings());
            CreateButton(menuCol.transform, "QuitGameBtn", "QUITTER", new Vector2(340, 38), new Color(0.36f, 0.13f, 0.18f), Application.Quit);

            _menuStatusText = CreateText(menuCol.transform, "MenuStatus", "", 14, TextAnchor.MiddleCenter, new Color(1f, 0.75f, 0.4f));
            _menuStatusText.rectTransform.sizeDelta = new Vector2(340, 58);

            // --- Scène Droite : Brief Opération / LAN / Compte VEXT ---
            var profileCol = CreateVerticalGroup(rowGo.transform, "ProfileCol", 12);
            profileCol.AddComponent<Image>().color = new Color(0.055f, 0.072f, 0.11f, 0.94f);
            var profBorder = profileCol.AddComponent<Outline>();
            profBorder.effectColor = new Color(0.22f, 0.28f, 0.38f, 0.50f);
            profBorder.effectDistance = new Vector2(1f, -1f);
            profileCol.GetComponent<VerticalLayoutGroup>().padding = new RectOffset(24, 24, 20, 20);
            var profLe = profileCol.AddComponent<LayoutElement>();
            profLe.preferredWidth = 488;

            // Both columns grow downwards from the top of the row when their content changes
            ((RectTransform)menuCol.transform).pivot = ((RectTransform)profileCol.transform).pivot = new Vector2(0.5f, 1f);
            _menuRow = rowGo.transform; _profileCol = profileCol.transform;
            _layoutMode = -1; ApplyScalerForAspect();

            // 1) Vue par défaut : Brief Opération & Opérateur
            _missionStage = CreateVerticalGroup(profileCol.transform, "MissionStage", 12);
            var opHead = CreateText(_missionStage.transform, "OpHead", "<b>OPÉRATION OVERCLOCK</b>", 18, TextAnchor.MiddleLeft, new Color(0.96f, 0.62f, 0.04f));
            opHead.supportRichText = true; opHead.rectTransform.sizeDelta = new Vector2(440, 28);
            var opTags = CreateText(_missionStage.transform, "OpTags", "5 MANCHES  ·  ÉCONOMIE TACTIQUE  ·  OVERCLOCK DRAFT", 14, TextAnchor.MiddleLeft, new Color(0.55f, 0.72f, 0.92f));
            opTags.rectTransform.sizeDelta = new Vector2(440, 22);
            var opDesc = CreateText(_missionStage.transform, "OpDesc", "Tactique 2D en équipe · Posez la charge sur A ou B (G) ou défendez les sites jusqu'à la fin du chrono.", 14, TextAnchor.UpperLeft, new Color(0.75f, 0.82f, 0.92f));
            opDesc.rectTransform.sizeDelta = new Vector2(440, 44);

            var skinCard = new GameObject("SkinCard", typeof(RectTransform), typeof(Image), typeof(Outline), typeof(HorizontalLayoutGroup));
            skinCard.transform.SetParent(_missionStage.transform, false);
            skinCard.GetComponent<RectTransform>().sizeDelta = new Vector2(440, 76);
            skinCard.GetComponent<Image>().color = new Color(0.035f, 0.048f, 0.075f, 0.95f);
            var scOutline = skinCard.GetComponent<Outline>();
            scOutline.effectColor = new Color(0.24f, 0.30f, 0.42f, 0.60f);
            scOutline.effectDistance = new Vector2(1f, -1f);
            var spr = skinCard.GetComponent<HorizontalLayoutGroup>();
            spr.padding = new RectOffset(12, 12, 10, 10);
            spr.spacing = 14; spr.childAlignment = TextAnchor.MiddleLeft; spr.childControlWidth = false; spr.childControlHeight = false;
            var swatchGo = new GameObject("SkinSwatch", typeof(RectTransform), typeof(Image), typeof(Outline));
            swatchGo.transform.SetParent(skinCard.transform, false);
            swatchGo.GetComponent<RectTransform>().sizeDelta = new Vector2(52, 52);
            swatchGo.GetComponent<Outline>().effectColor = new Color(1f, 1f, 1f, 0.25f);
            _skinSwatch = swatchGo.GetComponent<Image>();
            _skinSwatch.color = currentSkin.Team0Tint;
            var opMeta = CreateText(skinCard.transform, "OpMeta", $"TENUE ACTIVE : {currentSkin.Name}\nCliquez sur OPÉRATEUR à gauche pour changer", 14, TextAnchor.MiddleLeft, new Color(0.85f, 0.90f, 0.96f));
            opMeta.rectTransform.sizeDelta = new Vector2(340, 48);

            // 2) Vue En ligne / LAN (masquée par défaut)
            _lanStage = CreateVerticalGroup(profileCol.transform, "LanStage", 10);
            var lanHead = CreateText(_lanStage.transform, "LanHead", "<b>SALON PRIVÉ / ADRESSE IP</b>", 18, TextAnchor.MiddleLeft, new Color(0.58f, 0.78f, 1f));
            lanHead.supportRichText = true; lanHead.rectTransform.sizeDelta = new Vector2(440, 28);
            CreateButton(_lanStage.transform, "HostBtn", "CRÉER UN SALON (CODE + LAN)", new Vector2(440, 44), new Color(0.145f, 0.388f, 0.922f), OnHostClicked);
            var ipLabel = CreateText(_lanStage.transform, "IpLabel", "Code salon (6 caractères) ou adresse IP :", 14, TextAnchor.MiddleLeft, new Color(0.70f, 0.76f, 0.86f));
            ipLabel.rectTransform.sizeDelta = new Vector2(440, 22);
            var joinRow = new GameObject("JoinRow", typeof(RectTransform), typeof(HorizontalLayoutGroup));
            joinRow.transform.SetParent(_lanStage.transform, false);
            joinRow.GetComponent<RectTransform>().sizeDelta = new Vector2(440, 42);
            var jr = joinRow.GetComponent<HorizontalLayoutGroup>();
            jr.spacing = 10; jr.childAlignment = TextAnchor.MiddleLeft; jr.childControlWidth = false; jr.childControlHeight = false;
            _ipInput = CreateInputField(joinRow.transform, "Code ou 127.0.0.1");
            _ipInput.GetComponent<RectTransform>().sizeDelta = new Vector2(270, 42);
            CreateButton(joinRow.transform, "JoinBtn", "REJOINDRE", new Vector2(160, 42), new Color(0.20f, 0.255f, 0.333f), OnJoinClicked);
            _lanStage.SetActive(false);

            // 3) Vue Compte VEXT & Amis (masquée par défaut)
            _vextStage = CreateVerticalGroup(profileCol.transform, "VextStage", 10);
            var profHead = CreateText(_vextStage.transform, "ProfileHead", "<b>COMPTE &amp; AMIS VEXT</b>", 18, TextAnchor.MiddleLeft, new Color(0.96f, 0.62f, 0.04f));
            profHead.supportRichText = true; profHead.rectTransform.sizeDelta = new Vector2(440, 28);
            _vextLoginBox = CreateVerticalGroup(_vextStage.transform, "VextLoginBox", 6);
            _vextEmailInput = CreateInputField(_vextLoginBox.transform, "Email Vext");
            _vextEmailInput.GetComponent<RectTransform>().sizeDelta = new Vector2(440, 38);
            _vextPasswordInput = CreateInputField(_vextLoginBox.transform, "Mot de passe");
            _vextPasswordInput.GetComponent<RectTransform>().sizeDelta = new Vector2(440, 38);
            _vextPasswordInput.contentType = InputField.ContentType.Password;
            CreateButton(_vextLoginBox.transform, "VextLoginBtn", "CONNEXION VEXT", new Vector2(440, 38), new Color(0.18f, 0.50f, 0.42f), OnVextLoginClicked);
            RefreshVextBadge();

            var friendsTitle = CreateText(_vextStage.transform, "FriendsTitle", "AMIS VEXT", 14, TextAnchor.MiddleLeft, new Color(0.75f, 0.8f, 0.9f));
            friendsTitle.rectTransform.sizeDelta = new Vector2(440, 22);
            _friendsList = CreateVerticalGroup(_vextStage.transform, "FriendsList", 4).transform;
            RebuildFriendsList();
            _vextStage.SetActive(false);

            // Bottom Bar (38px)
            var bottomMenuBar = CreateRect(_menuPanel.transform, "MenuBottomBar", new Vector2(0f, 0f), new Vector2(1f, 0f), new Vector2(0, 19), new Vector2(0, 38));
            bottomMenuBar.gameObject.AddComponent<Image>().color = new Color(0.035f, 0.048f, 0.08f, 0.90f);
            var botDiv = CreateRect(bottomMenuBar, "BotBarDiv", new Vector2(0f, 1f), new Vector2(1f, 1f), Vector2.zero, new Vector2(0, 1));
            botDiv.gameObject.AddComponent<Image>().color = new Color(0.24f, 0.30f, 0.42f, 0.45f);
            var controlsHint = CreateText(bottomMenuBar, "ControlsHint", "ZQSD : Déplacer  ·  Clic G : Tirer  ·  G : Charge  ·  V : Ping  ·  B : Boutique  ·  Échap : Pause", 14, TextAnchor.MiddleCenter, new Color(0.62f, 0.70f, 0.80f));
            controlsHint.rectTransform.anchorMin = Vector2.zero;
            controlsHint.rectTransform.anchorMax = Vector2.one;
            controlsHint.rectTransform.offsetMin = Vector2.zero;
            controlsHint.rectTransform.offsetMax = Vector2.zero;

            // 2. HUD Panel
            _hudPanel = CreatePanel(_canvas.transform, "HudPanel", Color.clear);
            var topBar = CreateRect(_hudPanel.transform, "TopBar", new Vector2(0.5f, 1f), new Vector2(0.5f, 1f), new Vector2(0, -34), new Vector2(620, 44));
            topBar.gameObject.AddComponent<Image>().color = new Color(0.082f, 0.102f, 0.137f, 0.90f);
            _scoreText = CreateText(topBar, "ScoreText", "BLEU 0 — MANCHE 0 — 0 ROUGE", 18, TextAnchor.MiddleCenter, Color.white);
            var phaseWrap = CreateRect(_hudPanel.transform, "PhaseWrap", new Vector2(0.5f, 1f), new Vector2(0.5f, 1f), new Vector2(0, -71), new Vector2(620, 26));
            phaseWrap.gameObject.AddComponent<Image>().color = new Color(0.05f, 0.06f, 0.085f, 0.75f);
            _phaseText = CreateText(phaseWrap, "PhaseText", "WAITING", 15, TextAnchor.MiddleCenter, new Color(0.58f, 0.66f, 0.78f));

            var bottomBar = CreateRect(_hudPanel.transform, "BottomBar", new Vector2(0.5f, 0f), new Vector2(0.5f, 0f), new Vector2(0, 32), new Vector2(640, 36));
            bottomBar.gameObject.AddComponent<Image>().color = new Color(0.082f, 0.102f, 0.137f, 0.90f);
            _hpText = CreateText(bottomBar, "HpText", "PV : 100", 16, TextAnchor.MiddleCenter, new Color(0.30f, 0.85f, 0.55f));
            _hpText.rectTransform.sizeDelta = new Vector2(636, 36);
            // Remplacée par le HUD tactique (vie à gauche, arme à droite)
            bottomBar.gameObject.SetActive(false);

            // Bannière centrale (début / fin de manche)
            var banner = CreateRect(_hudPanel.transform, "Banner", new Vector2(0f, 0.5f), new Vector2(1f, 0.5f), new Vector2(0, 90), new Vector2(0, 96));
            banner.gameObject.AddComponent<Image>().color = new Color(0.03f, 0.04f, 0.06f, 0.72f);
            banner.GetComponent<Image>().raycastTarget = false;
            _bannerGroup = banner.gameObject.AddComponent<CanvasGroup>();
            _bannerGroup.alpha = 0f;
            _bannerGroup.blocksRaycasts = false;
            _bannerTitle = CreateText(banner, "BannerTitle", "", 34, TextAnchor.MiddleCenter, Color.white);
            _bannerTitle.rectTransform.anchoredPosition = new Vector2(0, 12);
            _bannerTitle.rectTransform.sizeDelta = new Vector2(900, 48);
            _bannerTitle.fontStyle = FontStyle.Bold;
            _bannerSub = CreateText(banner, "BannerSub", "", 15, TextAnchor.MiddleCenter, new Color(0.75f, 0.8f, 0.9f));
            _bannerSub.rectTransform.anchoredPosition = new Vector2(0, -26);
            _bannerSub.rectTransform.sizeDelta = new Vector2(900, 24);

            var addBotWrap = CreateRect(_hudPanel.transform, "AddBotWrap", new Vector2(1f, 1f), new Vector2(1f, 1f), new Vector2(-100, -34), new Vector2(170, 40));
            _addBotBtn = CreateButton(addBotWrap, "AddBotBtn", "+ AJOUTER UN BOT", new Vector2(170, 38), new Color(0.42f, 0.25f, 0.70f, 0.95f),
                () => MatchManager2v2.Instance?.AddBotServer());
            _addBotBtn.GetComponentInChildren<Text>().fontSize = 14;

            // Viseur, jauge de dash, fil des éliminations
            CombatHud = Breachline.UI.CombatHud.Build(_hudPanel.GetComponent<RectTransform>(), (RectTransform)_canvas.transform, _font);
            TacticalHud.Build(_hudPanel.GetComponent<RectTransform>(), _font);
            WaitingRoomPanel.Build(_hudPanel.GetComponent<RectTransform>(), _font);

            BuildBuyMenu();
            SettingsMenu.Create(_canvas.transform, _font);

            // 3. Draft Panel
            _draftPanel = CreatePanel(_canvas.transform, "DraftPanel", new Color(0.05f, 0.06f, 0.09f, 0.88f));
            var draftCol = CreateVerticalGroup(_draftPanel.transform, "DraftCol", 20);
            CreateText(draftCol.transform, "DraftTitle", "OVERCLOCK DRAFT — CHOISISSEZ UNE CARTE", 24, TextAnchor.MiddleCenter, new Color(0.96f, 0.62f, 0.04f));
            var row = new GameObject("CardsRow", typeof(RectTransform), typeof(HorizontalLayoutGroup), typeof(ContentSizeFitter));
            row.transform.SetParent(draftCol.transform, false);
            // La rangée prend la taille de ses cartes : elle reste centrée sous le titre
            var rowFit = row.GetComponent<ContentSizeFitter>();
            rowFit.horizontalFit = ContentSizeFitter.FitMode.PreferredSize;
            rowFit.verticalFit = ContentSizeFitter.FitMode.PreferredSize;
            var hlg = row.GetComponent<HorizontalLayoutGroup>();
            hlg.spacing = 18;
            hlg.childAlignment = TextAnchor.MiddleCenter;
            hlg.childControlWidth = false;
            hlg.childControlHeight = false;
            _cardsContainer = row.transform;

            // 4. Match Over Panel
            _matchOverPanel = CreatePanel(_canvas.transform, "MatchOverPanel", new Color(0.03f, 0.02f, 0.07f, 0.88f));
            var overCol = CreateVerticalGroup(_matchOverPanel.transform, "OverCol", 18);
            _matchOverText = CreateText(overCol.transform, "MatchOverText", "FIN DE PARTIE", 20, TextAnchor.MiddleCenter, new Color(0.85f, 0.88f, 0.95f));
            _matchOverText.rectTransform.sizeDelta = new Vector2(800, 170);
            _matchOverText.lineSpacing = 1.15f;
            var overRow = new GameObject("MatchOverRow", typeof(RectTransform), typeof(HorizontalLayoutGroup));
            overRow.transform.SetParent(overCol.transform, false);
            overRow.GetComponent<RectTransform>().sizeDelta = new Vector2(500, 44);
            var orl = overRow.GetComponent<HorizontalLayoutGroup>();
            orl.spacing = 16; orl.childAlignment = TextAnchor.MiddleCenter; orl.childControlWidth = false; orl.childControlHeight = false;
            _replayBtn = CreateButton(overRow.transform, "ReplayBtn", "REJOUER", new Vector2(220, 44), new Color(0.90f, 0.55f, 0.05f), () =>
            {
                StartCoroutine(RestartMatchRoutine());
            });
            CreateButton(overRow.transform, "QuitBtn", "MENU PRINCIPAL", new Vector2(220, 44), new Color(0.45f, 0.16f, 0.22f), () =>
            {
                NetworkManager.Singleton?.Shutdown();
            });
        }

        // ---------- Boutique (phase d'achat) ----------
        private GameObject _buyPanel;
        private RectTransform _buyBox;
        private GridLayoutGroup _buyGrid;
        private Text _buyHeader;
        private readonly System.Collections.Generic.List<(int index, Button button, Image bg, Text label)> _buyButtons =
            new System.Collections.Generic.List<(int, Button, Image, Text)>();
        private readonly System.Collections.Generic.List<(Button button, Image bg, Text label)> _tabButtons =
            new System.Collections.Generic.List<(Button, Image, Text)>();
        private static readonly string[] TabNames = { "PISTOLETS", "ARMES PRINCIPALES", "UTILITAIRES", "ÉQUIPEMENT" };
        private int _buyTab = 1;
        private int _buyTabShown = -1;
        private Button _rebuyButton;
        private Text _rebuyLabel;
        private bool _buyMenuWanted = true;
        private int _buyMenuRound = -1;
        private int _buyLayout = -1;
        private bool _wasBuyPhase;
        // Équipement de la manche précédente (pour « racheter »)
        private readonly System.Collections.Generic.List<int> _lastLoadout = new System.Collections.Generic.List<int>();
        /// <summary>Rachats déclenchés (auto-test).</summary>
        public static int Rebuys;

        /// <summary>Boutique affichée (lu par l'auto-test).</summary>
        public bool BuyMenuOpen => _buyPanel != null && _buyPanel.activeSelf;

        /// <summary>Le pointeur survole l'interface (pas de tir en cliquant sur un bouton).</summary>
        public static bool PointerOverUi => EventSystem.current != null && EventSystem.current.IsPointerOverGameObject();

        private const float CellW = 152f, CellH = 74f, CellGap = 8f;

        private static int TabOf(int shopIndex)
        {
            if (GearCatalog.IsGear(shopIndex)) return 3;
            if (UtilityCatalog.IsUtility(shopIndex)) return 2;
            return WeaponCatalog.GetByIndex(shopIndex).Category == WeaponCategory.Pistolet ? 0 : 1;
        }

        private Button AddShopButton(Transform parent, int shopIndex, string name, string text, Color color)
        {
            int captured = shopIndex;
            var btn = CreateButton(parent, name, text, new Vector2(CellW, CellH), color, () => OnBuyClicked(captured));
            var label = btn.GetComponentInChildren<Text>();
            label.fontSize = 14;
            label.supportRichText = true;
            label.rectTransform.sizeDelta = new Vector2(-8, -6);
            _buyButtons.Add((shopIndex, btn.GetComponent<Button>(), btn.GetComponent<Image>(), label));
            return btn.GetComponent<Button>();
        }

        private void BuildBuyMenu()
        {
            _buyPanel = new GameObject("BuyPanel", typeof(RectTransform));
            _buyPanel.transform.SetParent(_hudPanel.transform, false);
            var prt = _buyPanel.GetComponent<RectTransform>();
            prt.anchorMin = Vector2.zero;
            prt.anchorMax = Vector2.one;
            prt.offsetMin = Vector2.zero;
            prt.offsetMax = Vector2.zero;
            // Voile : la boutique occupe l'attention, le jeu passe au second plan
            var veil = prt.gameObject.AddComponent<Image>();
            veil.color = new Color(0.02f, 0.025f, 0.04f, 0.55f);

            _buyBox = CreateRect(_buyPanel.transform, "BuyBox", new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), new Vector2(0, -10), new Vector2(980, 420));
            var bg = _buyBox.gameObject.AddComponent<Image>();
            bg.color = new Color(0.045f, 0.055f, 0.08f, 0.97f);
            var outline = _buyBox.gameObject.AddComponent<Outline>();
            outline.effectColor = new Color(0.96f, 0.62f, 0.04f, 0.6f);
            outline.effectDistance = new Vector2(2f, -2f);

            _buyHeader = CreateText(_buyBox, "BuyHeader", "BOUTIQUE", 18, TextAnchor.MiddleCenter, Color.white);
            var hrt = _buyHeader.rectTransform;
            hrt.anchorMin = new Vector2(0f, 1f);
            hrt.anchorMax = new Vector2(1f, 1f);
            hrt.pivot = new Vector2(0.5f, 1f);
            hrt.anchoredPosition = new Vector2(0, -8);
            hrt.sizeDelta = new Vector2(-20, 58);
            _buyHeader.lineSpacing = 1.1f;

            // Onglets
            var tabsGo = new GameObject("BuyTabs", typeof(RectTransform), typeof(HorizontalLayoutGroup));
            tabsGo.transform.SetParent(_buyBox, false);
            var trt = tabsGo.GetComponent<RectTransform>();
            trt.anchorMin = trt.anchorMax = new Vector2(0.5f, 1f);
            trt.pivot = new Vector2(0.5f, 1f);
            trt.anchoredPosition = new Vector2(0, -70);
            trt.sizeDelta = new Vector2(760, 32);
            var thl = tabsGo.GetComponent<HorizontalLayoutGroup>();
            thl.spacing = 6; thl.childControlWidth = true; thl.childControlHeight = true; thl.childForceExpandWidth = true;
            for (int i = 0; i < TabNames.Length; i++)
            {
                int tab = i;
                var tb = CreateButton(tabsGo.transform, "Tab_" + i, TabNames[i], new Vector2(180, 32), new Color(0.12f, 0.15f, 0.22f), () =>
                {
                    NoteClick();
                    _buyTab = tab;
                    Breachline.Audio.Sfx.PlayUi(Breachline.Audio.SfxId.CardPick, 0.35f);
                });
                var tl = tb.GetComponentInChildren<Text>();
                tl.fontSize = 14; tl.supportRichText = true;
                _tabButtons.Add((tb.GetComponent<Button>(), tb.GetComponent<Image>(), tl));
            }

            var gridGo = new GameObject("BuyGrid", typeof(RectTransform), typeof(GridLayoutGroup));
            gridGo.transform.SetParent(_buyBox, false);
            var grt = gridGo.GetComponent<RectTransform>();
            grt.anchorMin = new Vector2(0.5f, 1f);
            grt.anchorMax = new Vector2(0.5f, 1f);
            grt.pivot = new Vector2(0.5f, 1f);
            grt.anchoredPosition = new Vector2(0, -114);
            _buyGrid = gridGo.GetComponent<GridLayoutGroup>();
            _buyGrid.cellSize = new Vector2(CellW, CellH);
            _buyGrid.spacing = new Vector2(CellGap, CellGap);
            _buyGrid.childAlignment = TextAnchor.UpperCenter;
            _buyGrid.constraint = GridLayoutGroup.Constraint.FixedColumnCount;
            _buyGrid.constraintCount = 5;

            // Armes en vente, par catégorie puis par prix
            var order = new System.Collections.Generic.List<int>();
            for (int i = 0; i < WeaponCatalog.All.Count; i++) if (WeaponCatalog.InShop(i)) order.Add(i);
            order.Sort((a, b) =>
            {
                var wa = WeaponCatalog.GetByIndex(a);
                var wb = WeaponCatalog.GetByIndex(b);
                int c = wa.Category.CompareTo(wb.Category);
                return c != 0 ? c : wa.Price.CompareTo(wb.Price);
            });
            foreach (int idx in order)
            {
                var w = WeaponCatalog.GetByIndex(idx);
                string head = w.CritChance > 0f ? $"  ·  tête {w.CritChance * 100f:0}%" : "";
                AddShopButton(gridGo.transform, idx, $"Buy_{w.Type}",
                    $"<b>{w.Name}</b>\n<size=12><color=#F5C542>{w.Price} or</color>  ·  {WeaponCatalog.CategoryLabel(w.Category)}</size>\n<size=11><color=#8FA3BF>dég. {w.DamagePerPellet}{(w.Pellets > 1 ? "×" + w.Pellets : "")}{head}  ·  portée {w.Range:0}  ·  {w.MagSize} cps</color></size>",
                    new Color(0.11f, 0.14f, 0.2f));
            }
            for (int k = 0; k < UtilityCatalog.Count; k++)
                AddShopButton(gridGo.transform, UtilityCatalog.ShopBase + k, $"Buy_Util{k}",
                    $"<b>{UtilityCatalog.Names[k]}</b>  <color=#9FD8FF>[{Binds.KeyName(Binds.Get(BindAction.Smoke + k))}]</color>\n<size=12><color=#F5C542>{UtilityCatalog.Prices[k]} or</color>  ·  utilitaire</size>\n<size=11><color=#8FA3BF>{UtilityCatalog.Descriptions[k]}</color></size>",
                    new Color(0.1f, 0.16f, 0.2f));
            // Armure et accessoires (montés sur l'arme principale, sinon le pistolet)
            for (int g = 0; g < GearCatalog.Count; g++)
            {
                string kind = GearCatalog.Slots[g] < 0 ? "équipement" : GearCatalog.SlotNames[GearCatalog.Slots[g]];
                AddShopButton(gridGo.transform, GearCatalog.ShopBase + g, $"Buy_Gear{g}",
                    $"<b>{GearCatalog.Names[g]}</b>\n<size=12><color=#F5C542>{GearCatalog.Prices[g]} or</color>  ·  {kind}</size>\n<size=11><color=#8FA3BF>{GearCatalog.Descriptions[g]}</color></size>",
                    new Color(0.12f, 0.13f, 0.2f));
            }

            // Racheter l'équipement de la manche précédente
            var rb = CreateButton(_buyBox, "Rebuy", "RACHETER", new Vector2(300, 34), new Color(0.16f, 0.36f, 0.62f), () => { NoteClick(); Rebuy(); });
            var rbrt = (RectTransform)rb.transform;
            rbrt.anchorMin = rbrt.anchorMax = new Vector2(0.5f, 0f);
            rbrt.pivot = new Vector2(0.5f, 0f);
            rbrt.anchoredPosition = new Vector2(0, 12);
            _rebuyButton = rb.GetComponent<Button>();
            _rebuyLabel = rb.GetComponentInChildren<Text>();
            _rebuyLabel.fontSize = 14; _rebuyLabel.supportRichText = true;
            _buyPanel.SetActive(false);
        }

        private void LayoutBuyMenu()
        {
            int mode = Screen.height > Screen.width ? 1 : 0;
            if (mode == _buyLayout && _buyTab == _buyTabShown) return;
            _buyLayout = mode;
            _buyTabShown = _buyTab;
            int visible = 0;
            foreach (var b in _buyButtons)
            {
                bool on = TabOf(b.index) == _buyTab;
                if (b.button.gameObject.activeSelf != on) b.button.gameObject.SetActive(on);
                if (on) visible++;
            }
            for (int i = 0; i < _tabButtons.Count; i++)
            {
                bool sel = i == _buyTab;
                _tabButtons[i].bg.color = sel ? new Color(0.96f, 0.62f, 0.04f, 0.9f) : new Color(0.12f, 0.15f, 0.22f);
                _tabButtons[i].label.color = sel ? new Color(0.05f, 0.05f, 0.07f) : new Color(0.85f, 0.88f, 0.95f);
                _tabButtons[i].label.text = mode == 1 ? TabNames[i].Replace("ARMES ", "") : TabNames[i];
            }
            int cols = mode == 1 ? 3 : 5;
            int rows = Mathf.Max(1, Mathf.CeilToInt(visible / (float)cols));
            // Hauteur fixe (celle de l'onglet le plus garni) : la boîte ne saute pas d'un onglet à l'autre
            int maxRows = mode == 1 ? 5 : 3;
            rows = Mathf.Max(rows, maxRows);
            _buyGrid.constraintCount = cols;
            float gridW = cols * CellW + (cols - 1) * CellGap;
            float gridH = rows * CellH + (rows - 1) * CellGap;
            ((RectTransform)_buyGrid.transform).sizeDelta = new Vector2(gridW, gridH);
            ((RectTransform)_tabButtons[0].button.transform.parent).sizeDelta = new Vector2(gridW, 32);
            _buyBox.sizeDelta = new Vector2(gridW + 28, gridH + 114 + 58);
        }

        private void OnBuyClicked(int shopIndex)
        {
            NoteClick();
            var local = FindLocalPlayer();
            var weapon = local != null ? local.Weapon : null;
            if (weapon == null) return;
            // Article possédé : un clic le revend
            if (weapon.Owns(shopIndex)) weapon.RequestSell(shopIndex);
            else weapon.RequestBuy(shopIndex);
            Breachline.Audio.Sfx.PlayUi(Breachline.Audio.SfxId.CardPick, 0.6f);
        }

        /// <summary>Rachète l'équipement de la manche précédente (dans l'ordre : armes, armure, accessoires, utilitaires).</summary>
        private void Rebuy()
        {
            var local = FindLocalPlayer();
            var weapon = local != null ? local.Weapon : null;
            if (weapon == null || _lastLoadout.Count == 0) return;
            int sent = 0;
            foreach (int idx in _lastLoadout)
                if (!weapon.Owns(idx)) { weapon.RequestBuy(idx); sent++; }
            if (sent > 0) { Rebuys++; Breachline.Audio.Sfx.PlayUi(Breachline.Audio.SfxId.CardPick, 0.7f); }
        }

        private void RememberLoadout(NetworkWeapon2D weapon)
        {
            if (weapon == null) return;
            var list = new System.Collections.Generic.List<int>();
            if (weapon.PrimaryIndex.Value >= 0) list.Add(weapon.PrimaryIndex.Value);
            if (weapon.SecondaryIndex.Value >= 0) list.Add(weapon.SecondaryIndex.Value);
            for (int g = 0; g < GearCatalog.Count; g++) if (GearCatalog.Has(weapon.GearMask.Value, (Gear)g)) list.Add(GearCatalog.ShopBase + g);
            for (int k = 0; k < UtilityCatalog.Count; k++) if (weapon.HasUtility((UtilityKind)k)) list.Add(UtilityCatalog.ShopBase + k);
            // On ne garde que des achats réels (rien acheté = on garde le précédent)
            if (list.Count == 0) return;
            _lastLoadout.Clear();
            _lastLoadout.AddRange(list);
        }

        private int LoadoutCost(NetworkWeapon2D weapon)
        {
            int cost = 0;
            foreach (int idx in _lastLoadout) if (weapon == null || !weapon.Owns(idx)) cost += NetworkWeapon2D.ShopPrice(idx);
            return cost;
        }

        /// <summary>Auto-test : clique sur le bouton d'achat de l'arme (même chemin qu'un joueur).</summary>
        public bool ClickBuy(int weaponIndex)
        {
            foreach (var b in _buyButtons)
            {
                if (b.index != weaponIndex) continue;
                _buyTab = TabOf(weaponIndex);
                LayoutBuyMenu();
                if (!b.button.interactable || !b.button.gameObject.activeInHierarchy) return false;
                b.button.onClick.Invoke();
                return true;
            }
            return false;
        }

        /// <summary>Auto-test : onglet affiché.</summary>
        public void ShowTabForTest(int tab) { _buyTab = Mathf.Clamp(tab, 0, TabNames.Length - 1); }

        private void UpdateBuyMenu(MatchManager2v2 mgr, NetworkPlayerController2D local)
        {
            bool buyPhase = mgr.BuyPhaseActive && local != null && local.IsAlive.Value && !VextBridge.Config.IsBot;
            // Fin de la phase d'achat : on mémorise l'équipement pour le rachat
            if (_wasBuyPhase && !mgr.BuyPhaseActive && local != null) RememberLoadout(local.Weapon);
            _wasBuyPhase = mgr.BuyPhaseActive;
            if (!buyPhase) ShopVisible = false;
            if (mgr.CurrentRound.Value != _buyMenuRound && buyPhase)
            {
                _buyMenuRound = mgr.CurrentRound.Value;
                _buyMenuWanted = true; // s'ouvre à chaque phase d'achat
                _buyTab = local.Weapon != null && local.Weapon.PrimaryIndex.Value >= 0 ? 3 : 1;
            }
            if (buyPhase && !SettingsMenu.IsOpen && Binds.Down(BindAction.Shop)) _buyMenuWanted = !_buyMenuWanted;
            if (buyPhase && !SettingsMenu.IsOpen && Binds.Down(BindAction.Rebuy)) Rebuy();

            bool show = buyPhase && _buyMenuWanted && !SettingsMenu.IsOpen;
            if (_buyPanel.activeSelf != show) _buyPanel.SetActive(show);
            ShopVisible = show;
            if (!show) return;
            LayoutBuyMenu();

            var weapon = local.Weapon;
            int credits = weapon != null ? weapon.Credits.Value : 0;
            int owned = weapon != null ? weapon.PrimaryIndex.Value : -1;
            string ownedName = owned >= 0 ? WeaponCatalog.GetByIndex(owned).Name : "aucune";
            string secName = weapon != null ? WeaponCatalog.GetByIndex(weapon.SecondaryOrSidearm).Name : "-";
            string shopKey = Binds.KeyName(Binds.Get(BindAction.Shop));
            _buyHeader.text = $"<b>PHASE D'ACHAT</b> — départ dans <color=#F5A00A>{mgr.PrepSecondsLeft.Value}s</color>      <color=#F5C542><b>{credits} or</b></color>\n" +
                              (_buyLayout == 1
                                  ? $"<size=12><color=#9AA4B5>{ownedName}  ·  {secName}\nclic : acheter / revendre  ·  {shopKey} : fermer</color></size>"
                                  : $"<size=13><color=#9AA4B5>Principale : <b>{ownedName}</b>   ·   Secondaire : <b>{secName}</b>   ·   clic : acheter, re-clic : revendre   ·   {shopKey} : fermer</color></size>");
            foreach (var b in _buyButtons)
            {
                int price = NetworkWeapon2D.ShopPrice(b.index);
                bool isOwned = weapon != null && weapon.Owns(b.index);
                bool fits = weapon == null || weapon.GearFits(b.index);
                bool affordable = price <= credits && fits;
                b.button.interactable = isOwned || affordable;
                b.bg.color = isOwned ? new Color(0.13f, 0.38f, 0.24f) : affordable ? new Color(0.11f, 0.15f, 0.22f) : new Color(0.08f, 0.08f, 0.1f);
                b.label.color = affordable || isOwned ? new Color(0.9f, 0.93f, 0.98f) : new Color(0.45f, 0.47f, 0.52f);
            }
            string rebuyKey = Binds.KeyName(Binds.Get(BindAction.Rebuy));
            int cost = LoadoutCost(weapon);
            bool canRebuy = _lastLoadout.Count > 0 && cost > 0 && cost <= credits;
            _rebuyButton.interactable = canRebuy;
            _rebuyLabel.text = _lastLoadout.Count == 0 ? $"RACHETER  <size=12>({rebuyKey}) — rien à racheter</size>"
                : cost == 0 ? $"RACHETER  <size=12>({rebuyKey}) — déjà équipé</size>"
                : $"<b>RACHETER</b>  <size=12>({rebuyKey}) — {cost} or</size>";
        }

        private GameObject CreatePanel(Transform parent, string name, Color color)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Image));
            go.transform.SetParent(parent, false);
            var rt = go.GetComponent<RectTransform>();
            rt.anchorMin = Vector2.zero;
            rt.anchorMax = Vector2.one;
            rt.offsetMin = Vector2.zero;
            rt.offsetMax = Vector2.zero;
            var img = go.GetComponent<Image>();
            img.color = color;
            img.raycastTarget = color.a > 0.01f;
            return go;
        }

        private RectTransform CreateRect(Transform parent, string name, Vector2 min, Vector2 max, Vector2 pos, Vector2 size)
        {
            var go = new GameObject(name, typeof(RectTransform));
            go.transform.SetParent(parent, false);
            var rt = go.GetComponent<RectTransform>();
            rt.anchorMin = min;
            rt.anchorMax = max;
            rt.anchoredPosition = pos;
            rt.sizeDelta = size;
            return rt;
        }

        private GameObject CreateVerticalGroup(Transform parent, string name, float spacing)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(VerticalLayoutGroup), typeof(ContentSizeFitter));
            go.transform.SetParent(parent, false);
            var vlg = go.GetComponent<VerticalLayoutGroup>();
            vlg.spacing = spacing;
            vlg.childAlignment = TextAnchor.MiddleCenter;
            vlg.childControlWidth = false;
            vlg.childControlHeight = false;
            var csf = go.GetComponent<ContentSizeFitter>();
            csf.horizontalFit = ContentSizeFitter.FitMode.PreferredSize;
            csf.verticalFit = ContentSizeFitter.FitMode.PreferredSize;
            return go;
        }

        private Text CreateText(Transform parent, string name, string content, int fontSize, TextAnchor anchor, Color color)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Text));
            go.transform.SetParent(parent, false);
            var rt = go.GetComponent<RectTransform>();
            rt.sizeDelta = new Vector2(580, Mathf.Max(32, fontSize + 18));
            var t = go.GetComponent<Text>();
            t.font = _font;
            t.text = content;
            t.fontSize = fontSize;
            t.alignment = anchor;
            t.color = color;
            return t;
        }

        private InputField CreateInputField(Transform parent, string defaultValue)
        {
            var go = new GameObject("IpInput", typeof(RectTransform), typeof(Image), typeof(InputField));
            go.transform.SetParent(parent, false);
            go.GetComponent<RectTransform>().sizeDelta = new Vector2(260, 40);
            go.GetComponent<Image>().color = new Color(0.15f, 0.12f, 0.22f, 1f);

            var txt = CreateText(go.transform, "Text", defaultValue, 16, TextAnchor.MiddleCenter, Color.white);
            txt.rectTransform.anchorMin = Vector2.zero;
            txt.rectTransform.anchorMax = Vector2.one;
            txt.rectTransform.sizeDelta = Vector2.zero;

            var input = go.GetComponent<InputField>();
            input.textComponent = txt;
            input.text = defaultValue;
            return input;
        }

        private GameObject CreateButton(Transform parent, string name, string label, Vector2 size, Color bgColor, UnityEngine.Events.UnityAction onClick)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Image), typeof(Button));
            go.transform.SetParent(parent, false);
            go.GetComponent<RectTransform>().sizeDelta = size;
            go.GetComponent<Image>().color = bgColor;
            var button = go.GetComponent<Button>();
            // Marque le clic comme géré pour que le filet de sécurité ne le rejoue pas
            button.onClick.AddListener(() => _clickHandledFrame = Time.frameCount);
            button.onClick.AddListener(onClick);

            var txt = CreateText(go.transform, "Label", label, 16, TextAnchor.MiddleCenter, Color.white);
            txt.rectTransform.anchorMin = Vector2.zero;
            txt.rectTransform.anchorMax = Vector2.one;
            txt.rectTransform.sizeDelta = new Vector2(-16, -16);
            return go;
        }
    }
}
