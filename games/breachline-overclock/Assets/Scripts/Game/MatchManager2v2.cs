using System.Collections.Generic;
using Breachline.Cards;
using Breachline.Player;
using Unity.Collections;
using Unity.Netcode;
using UnityEngine;

namespace Breachline.Game
{
    public enum MatchPhase
    {
        WaitingForPlayers,
        PlayingRound,
        CardDraft,
        MatchOver
    }

    /// <summary>
    /// Server-authoritative 2v2 BO5 round loop with Overclock card drafts between rounds.
    /// </summary>
    public class MatchManager2v2 : NetworkBehaviour
    {
        [Header("Match Settings")]
        [Tooltip("Manches à gagner (changement de camp à la mi-temps)")]
        [SerializeField] private int roundsToWinMatch = 5;
        [SerializeField] private float cardDraftTimeoutSeconds = 15f;
        [SerializeField] private Transform[] team0Spawns;
        [SerializeField] private Transform[] team1Spawns;

        public readonly NetworkVariable<MatchPhase> Phase = new NetworkVariable<MatchPhase>(
            MatchPhase.WaitingForPlayers, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        public readonly NetworkVariable<int> Team0Score = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        public readonly NetworkVariable<int> Team1Score = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        public readonly NetworkVariable<int> CurrentRound = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        private readonly Dictionary<ulong, NetworkPlayerController2D> _players = new Dictionary<ulong, NetworkPlayerController2D>();
        private readonly HashSet<ulong> _draftedClients = new HashSet<ulong>();
        private int _losingTeamForDraft = -1;
        private float _draftEndTime;
        private List<string> _offeredCardIds = new List<string>();
        [SerializeField] private float roundEndPauseSeconds = 3f;
        private float _roundEndAt = -1f;

        // ---- Rythme stratégique ----
        [Header("Manche (rythme lent)")]
        [SerializeField] private float roundLength = 180f;
        [Tooltip("Phase d'achat : on choisit son arme, personne ne bouge")]
        [SerializeField] private float buySeconds = 20f;
        [Tooltip("Cartes Overclock entre les manches (en pause : remplacées par l'économie)")]
        [SerializeField] private bool cardDraftEnabled = false;

        // ---- Économie (or) ----
        public const int StartCredits = 800;
        public const int WinReward = 3000;
        public const int LossReward = 1900;
        public const int LossStreakBonus = 300;
        private int _lossStreak0, _lossStreak1;
        public static int LastLossBonusApplied { get; private set; }

        /// <summary>Joueurs par équipe (affichage) ; 0 = libre.</summary>
        public readonly NetworkVariable<int> TeamSize = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        /// <summary>Partie contre des bots : taille d'équipe demandée par le menu (lu par le serveur au démarrage).</summary>
        public static int RequestedBotTeamSize;
        /// <summary>Dedicated server: players per team chosen on the command line; 0 on a player's host.</summary>
        public static int ServerFormat;

        /// <summary>Dedicated server: players wait here before each match instead of starting at two.</summary>
        public readonly NetworkVariable<bool> HasWaitingRoom = new NetworkVariable<bool>(
            false, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);
        /// <summary>Dedicated server: seconds before the final score gives way to the waiting room.</summary>
        public readonly NetworkVariable<int> RematchSecondsLeft = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);
        private float _rematchAt;
        private readonly MatchReport _report = new MatchReport();
        private readonly ReturningPlayers _returning = new ReturningPlayers();
        private readonly ForfeitRule _forfeit = new ForfeitRule();
        /// <summary>Verified accounts of the connected players; the account gate has already forgotten them when they leave.</summary>
        private readonly Dictionary<ulong, string> _accountIds = new Dictionary<ulong, string>();
        private bool MatchInProgress => Phase.Value == MatchPhase.PlayingRound || Phase.Value == MatchPhase.CardDraft;
        /// <summary>Too late to enter the current round: a player joining now watches it.</summary>
        public bool RoundUnderway => MatchInProgress && !BuyPhaseActive;
        public bool InWaitingRoom => HasWaitingRoom.Value && Phase.Value == MatchPhase.WaitingForPlayers;
        private const ulong AiKeyBase = 1_000_000UL;
        private int _botCounter;
        private static readonly string[] BotNames = { "Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India", "Juliett" };

        /// <summary>Phase d'achat en cours (début de manche, joueurs gelés).</summary>
        public bool BuyPhaseActive => Phase.Value == MatchPhase.PlayingRound && PrepSecondsLeft.Value > 0 && !RoundEnding.Value;
        public float BuySeconds => buySeconds;
        [Tooltip("Secondes de présence seule sur un site pour le capturer")]
        [SerializeField] private float captureDuration = 25f;
        [Tooltip("Secondes après la préparation avant que les sites s'ouvrent (phase de placement / reconnaissance)")]
        [SerializeField] private float siteUnlockSeconds = 30f;
        private float _sitesOpenAt;

        /// <summary>Secondes avant l'ouverture des sites (0 = ouverts).</summary>
        public readonly NetworkVariable<int> SitesLockedFor = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);
        public bool SitesOpen => SitesLockedFor.Value <= 0;
        /// <summary>Ouverture des sites : au plus un quart de la manche (manches courtes de test).</summary>
        private float UnlockDelay => Mathf.Min(Mathf.Min(12f, siteUnlockSeconds), RoundDuration * 0.15f); // mode charge : courte attente avant la pose
        private float _roundDeadline;
        private float _prepEnd;
        private float _roundStartTime;
        private float _firstContactTime = -1f;
        private int _pelletsFiredAtStart, _pelletsHitAtStart;

        /// <summary>Pause de fin de manche : plus personne ne bouge ni ne tire.</summary>
        public readonly NetworkVariable<bool> RoundEnding = new NetworkVariable<bool>(
            false, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        public enum RoundEndReason { Elimination = 0, Timeout = 1, Capture = 2, BombExploded = 3, BombDefused = 4, Forfeit = 5 }

        /// <summary>Secondes restantes dans la manche (mis à jour par le serveur chaque seconde).</summary>
        public readonly NetworkVariable<int> RoundSecondsLeft = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        /// <summary>Secondes de préparation restantes (on ne bouge ni ne tire tant que &gt; 0).</summary>
        public readonly NetworkVariable<int> PrepSecondsLeft = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        /// <summary>Comment s'est terminée la dernière manche.</summary>
        public readonly NetworkVariable<RoundEndReason> LastRoundEnd = new NetworkVariable<RoundEndReason>(
            RoundEndReason.Elimination, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        /// <summary>Site capturé à la dernière manche (A/B), si capture.</summary>
        public readonly NetworkVariable<FixedString32Bytes> LastCapturedSite = new NetworkVariable<FixedString32Bytes>(
            "", NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        /// <summary>Progression des sites (dans l'ordre de ControlZone.All trié par nom) : -1 rouge … +1 bleu.</summary>
        public readonly NetworkVariable<float> CaptureA = new NetworkVariable<float>(
            0f, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);
        public readonly NetworkVariable<float> CaptureB = new NetworkVariable<float>(
            0f, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);
        public readonly NetworkVariable<bool> ContestedA = new NetworkVariable<bool>(
            false, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);
        public readonly NetworkVariable<bool> ContestedB = new NetworkVariable<bool>(
            false, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        // ---- Attaque / défense : charge à poser (attaquants) et à désamorcer (défenseurs) ----
        public const float PlantSeconds = 4f;
        public const float DefuseSeconds = 7f;
        public const float BombSeconds = 40f;
        public const float DefuseRadius = 1.5f;
        public const int PlantReward = 300;
        public const int DefuseReward = 300;
        public enum BombPhase { None = 0, Planted = 1, Defused = 2, Exploded = 3 }

        /// <summary>Équipe qui attaque (pose la charge) ; l'autre défend. Change à la mi-temps.</summary>
        public readonly NetworkVariable<int> AttackingTeam = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);
        public readonly NetworkVariable<BombPhase> Bomb = new NetworkVariable<BombPhase>(
            BombPhase.None, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);
        public readonly NetworkVariable<Vector2> BombPos = new NetworkVariable<Vector2>(
            Vector2.zero, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);
        public readonly NetworkVariable<FixedString32Bytes> BombSite = new NetworkVariable<FixedString32Bytes>(
            "", NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);
        public readonly NetworkVariable<int> BombSecondsLeft = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);
        private float _bombExplodeAt;
        private bool _halftimeDone;

        /// <summary>Manches avant le changement de camp.</summary>
        public int HalfRounds => Breachline.Vext.VextBridge.Config.HalfRounds > 0 ? Breachline.Vext.VextBridge.Config.HalfRounds : roundsToWinMatch - 1;
        public int RoundsToWin => roundsToWinMatch;
        public bool IsAttacker(int team) => team == AttackingTeam.Value;
        /// <summary>Compteurs (auto-test).</summary>
        public static int Plants, Defuses, Explosions, Halftimes;

        /// <summary>Site (zone) contenant ce point, ou null.</summary>
        public static ControlZone SiteAt(Vector2 pos)
        {
            foreach (var z in ControlZone.All) if (z != null && z.Contains(pos)) return z;
            return null;
        }

        private float RoundDuration => Breachline.Vext.VextBridge.Config.RoundSeconds > 0f
            ? Breachline.Vext.VextBridge.Config.RoundSeconds
            : roundLength;
        private int _pendingLoser;
        private bool _pendingMatchOver;

        public static MatchManager2v2 Instance { get; private set; }
        public int ClientDraftTeam { get; private set; } = -1;
        public string[] ClientOfferedCardIds { get; private set; } = System.Array.Empty<string>();
        public event System.Action OnDraftOffered;

        public override void OnNetworkSpawn()
        {
            Instance = this;
            if (!IsServer) return;
            if (ServerFormat > 0)
            {
                TeamSize.Value = ServerFormat;
                HasWaitingRoom.Value = true;
            }
            NetworkManager.OnClientConnectedCallback += OnClientConnected;
            NetworkManager.OnClientDisconnectCallback += OnClientDisconnected;
        }

        public override void OnNetworkDespawn()
        {
            if (!IsServer || NetworkManager == null) return;
            NetworkManager.OnClientConnectedCallback -= OnClientConnected;
            NetworkManager.OnClientDisconnectCallback -= OnClientDisconnected;
        }

        private void OnClientConnected(ulong clientId)
        {
            var playerObj = NetworkManager.SpawnManager.GetPlayerNetworkObject(clientId);
            if (playerObj == null) return;

            var controller = playerObj.GetComponent<NetworkPlayerController2D>();
            if (controller == null) return;

            if (VextAccountGate.TryGetUserId(clientId, out string userId)) _accountIds[clientId] = userId;
            bool returning = _returning.TryTake(userId, out int previousTeam, out PlayerLoadout loadout);
            controller.TeamId.Value = ReturningPlayers.ChooseTeam(returning ? previousTeam : -1, CountTeam(0), CountTeam(1), TeamSize.Value);
            _players[clientId] = controller;
            if (MatchInProgress) EnterMatchServer(clientId, controller, returning ? loadout : PlayerLoadout.Empty(StartCredits), returning);
            else if (HasWaitingRoom.Value) PlaceInCampServer(controller);

            if (Phase.Value == MatchPhase.WaitingForPlayers && !HasWaitingRoom.Value && RequestedBotTeamSize <= 0 && _players.Count >= 2)
            {
                StartMatchServer();
            }
        }

        /// <summary>
        /// A player joining during the buy phase plays the round. Later, it watches until the next one: entering a
        /// fight halfway would let a dead player reconnect to come back to life.
        /// </summary>
        private void EnterMatchServer(ulong clientId, NetworkPlayerController2D player, PlayerLoadout loadout, bool returning)
        {
            player.Weapon?.RestoreLoadoutServer(loadout);
            bool plays = !RoundUnderway;
            if (plays)
            {
                AddToReportServer(clientId, player);
                PlaceInCampServer(player);
            }
            else player.WaitForNextRoundServer();
            Debug.Log($"[Match] {player.PlayerName.Value} {(returning ? "is back" : "joins")} in team {player.TeamId.Value} with {loadout.Credits} credits, {(plays ? "plays this round" : "waits for the next round")}");
        }

        /// <summary>
        /// Players are created at the center of the map, inside a bunker: physics throws them out of it, and the
        /// movement check would send them back into the wall until it removes them.
        /// </summary>
        private void PlaceInCampServer(NetworkPlayerController2D player)
        {
            var taken = new List<Vector2>();
            foreach (var other in _players.Values) if (other != player) taken.Add(other.transform.position);
            if (TryRandomCampSpawn(player.TeamId.Value, taken, out Vector2 spawn)) player.ResetForRoundServer(spawn);
        }

        private void OnClientDisconnected(ulong clientId)
        {
            _accountIds.TryGetValue(clientId, out string userId);
            _accountIds.Remove(clientId);
            if (!_players.TryGetValue(clientId, out var player)) return;
            _players.Remove(clientId);
            if (MatchInProgress && player != null && player.Weapon != null)
                _returning.Save(userId, player.TeamId.Value, player.Weapon.SaveLoadout(), !BuyPhaseActive && !RoundEnding.Value);
        }

        /// <summary>Zones de capture triées (A puis B).</summary>
        public static ControlZone ZoneA => ZoneAt(0);
        public static ControlZone ZoneB => ZoneAt(1);
        private static ControlZone ZoneAt(int i)
        {
            var zones = ControlZone.All;
            if (zones.Count <= i) return null;
            var sorted = new List<ControlZone>(zones);
            sorted.Sort((a, b) => string.CompareOrdinal(a.Label, b.Label));
            return sorted[i];
        }

        private void LateUpdate()
        {
            // Affichage des sites sur tous les clients
            var a = ZoneA; var b = ZoneB;
            if (a != null) { a.Progress = CaptureA.Value; a.Contested = ContestedA.Value; }
            if (b != null) { b.Progress = CaptureB.Value; b.Contested = ContestedB.Value; }
            bool locked = Phase.Value == MatchPhase.PlayingRound && SitesLockedFor.Value > 0;
            if (a != null) a.LockedFor = locked ? SitesLockedFor.Value : 0;
            if (b != null) b.LockedFor = locked ? SitesLockedFor.Value : 0;
            BombVisual.Sync(this);
            if (TeamSize.Value > 0 && ArenaLayout.AppliedFor != TeamSize.Value) ArenaLayout.Apply(TeamSize.Value);
        }

        private void Update()
        {
            if (!IsServer) return;

            if (HasWaitingRoom.Value && UpdateWaitingRoomServer()) return;

            // Partie contre des bots : on complète les deux équipes dès que l'hôte est là
            if (Phase.Value == MatchPhase.WaitingForPlayers && RequestedBotTeamSize > 0 && _players.Count >= 1)
            {
                int size = Mathf.Clamp(RequestedBotTeamSize, 1, 5);
                RequestedBotTeamSize = 0;
                TeamSize.Value = size;
                ArenaLayout.Apply(size);
                while (CountTeam(0) < size) SpawnAiServer(0);
                while (CountTeam(1) < size) SpawnAiServer(1);
                Debug.Log($"[Match] Partie {size}v{size} contre des bots ({_players.Count} joueurs)");
                StartMatchServer();
                return;
            }

            if (Phase.Value == MatchPhase.PlayingRound)
            {
                if (_roundEndAt > 0f)
                {
                    // Courte pause après la fin de manche : bannière + effet visibles avant le draft
                    if (Time.time >= _roundEndAt)
                    {
                        _roundEndAt = -1f;
                        if (_pendingMatchOver) EndMatchServer();
                        else if (cardDraftEnabled) StartCardDraftServer(_pendingLoser);
                        else StartNextRoundServer();
                    }
                    return;
                }

                // Préparation : on se place, on observe
                int prep = Mathf.Max(0, Mathf.CeilToInt(_prepEnd - Time.time));
                if (PrepSecondsLeft.Value != prep) PrepSecondsLeft.Value = prep;
                if (prep > 0) return;

                TrackFirstContact();
                if (Bomb.Value == BombPhase.Planted)
                {
                    // Charge posée : son minuteur remplace le chrono de manche
                    int bl = Mathf.Max(0, Mathf.CeilToInt(_bombExplodeAt - Time.time));
                    if (BombSecondsLeft.Value != bl) BombSecondsLeft.Value = bl;
                    if (RoundSecondsLeft.Value != bl) RoundSecondsLeft.Value = bl;
                    UpdateInteractions();
                    if (_roundEndAt > 0f) return;
                    if (Time.time >= _bombExplodeAt) { ExplodeBomb(); return; }
                    // Après la pose, éliminer les attaquants ne suffit pas : il faut désamorcer
                    if (!HasAlivePlayer(1 - AttackingTeam.Value)) DeclareRoundWinner(AttackingTeam.Value, RoundEndReason.Elimination);
                    return;
                }

                int left = Mathf.Max(0, Mathf.CeilToInt(_roundDeadline - Time.time));
                if (RoundSecondsLeft.Value != left) RoundSecondsLeft.Value = left;
                if (left <= 0) { EndRoundOnTimeout(); return; }
                int locked = Mathf.Max(0, Mathf.CeilToInt(_sitesOpenAt - Time.time));
                if (SitesLockedFor.Value != locked)
                {
                    SitesLockedFor.Value = locked;
                    if (locked == 0) Debug.Log("[Match] Pose de la charge possible");
                }
                if (locked == 0)
                {
                    UpdateInteractions();
                    if (_roundEndAt > 0f || Bomb.Value == BombPhase.Planted) return;
                }
                CheckRoundElimination();
            }
            else if (Phase.Value == MatchPhase.CardDraft && Time.time >= _draftEndTime)
            {
                StartNextRoundServer();
            }
        }

        /// <summary>Capture d'un site : présence seule = progression ; deux équipes = contesté (gelé) ; vide = lente décroissance.</summary>
        private bool UpdateCapture(ControlZone zone, NetworkVariable<float> progress, NetworkVariable<bool> contested)
        {
            if (zone == null) return false;
            int blue = 0, red = 0;
            foreach (var p in _players.Values)
            {
                if (p == null || !p.IsAlive.Value || !zone.Contains(p.transform.position)) continue;
                if (p.TeamId.Value == 0) blue++; else red++;
            }
            bool isContested = blue > 0 && red > 0;
            if (contested.Value != isContested) contested.Value = isContested;

            float v = progress.Value;
            float step = Time.deltaTime / Mathf.Max(1f, captureDuration);
            if (isContested) { }
            else if (blue > 0) v += v < 0f ? step * 2f : step;   // neutraliser l'adversaire va deux fois plus vite
            else if (red > 0) v -= v > 0f ? step * 2f : step;
            else v = Mathf.MoveTowards(v, 0f, step * 0.3f);
            v = Mathf.Clamp(v, -1f, 1f);
            if (!Mathf.Approximately(v, progress.Value)) progress.Value = v;

            if (Mathf.Abs(v) >= 1f)
            {
                LastCapturedSite.Value = zone.Label;
                Debug.Log($"[Match] Site {zone.Label} capturé par l'équipe {(v > 0 ? "BLEUE" : "ROUGE")}");
                DeclareRoundWinner(v > 0 ? 0 : 1, RoundEndReason.Capture);
                return true;
            }
            return false;
        }

        private void TrackFirstContact()
        {
            if (_firstContactTime >= 0f) return;
            foreach (var p in _players.Values)
                foreach (var q in _players.Values)
                {
                    if (p == null || q == null || p.TeamId.Value == q.TeamId.Value || !p.IsAlive.Value || !q.IsAlive.Value) continue;
                    if (!p.CanSee(q.transform.position)) continue;
                    _firstContactTime = Time.time - _prepEnd;
                    Debug.Log($"[Match] Premier contact après {_firstContactTime:0.0}s");
                    return;
                }
        }

        /// <summary>Chrono écoulé sans pose de la charge : la défense a tenu.</summary>
        private void EndRoundOnTimeout()
        {
            Debug.Log("[Match] Temps écoulé : la défense a tenu");
            DeclareRoundWinner(1 - AttackingTeam.Value, RoundEndReason.Timeout);
        }

        // ---- Poser / désamorcer (serveur) : rester immobile en maintenant la touche ----
        private void UpdateInteractions()
        {
            int att = AttackingTeam.Value;
            foreach (var p in _players.Values)
            {
                if (p == null) continue;
                int kind = 0;
                if (p.IsAlive.Value && p.InteractHeld && p.ObservedSpeed < 0.6f)
                {
                    Vector2 pos = p.transform.position;
                    if (Bomb.Value == BombPhase.None && p.TeamId.Value == att && SiteAt(pos) != null) kind = 1;
                    else if (Bomb.Value == BombPhase.Planted && p.TeamId.Value != att && (pos - BombPos.Value).magnitude <= DefuseRadius) kind = 2;
                }
                if (kind == 0) { p.SetActionServer(0, 0f); continue; }
                float prog = (p.ActionKind.Value == kind ? p.ActionProgressServer : 0f) + Time.deltaTime / (kind == 1 ? PlantSeconds : DefuseSeconds);
                if (prog >= 1f)
                {
                    p.SetActionServer(0, 0f);
                    if (kind == 1) PlantBomb(p); else DefuseBomb(p);
                    return;
                }
                p.SetActionServer(kind, prog);
            }
        }

        private void PlantBomb(NetworkPlayerController2D p)
        {
            Vector2 pos = p.transform.position;
            var site = SiteAt(pos);
            Bomb.Value = BombPhase.Planted;
            BombPos.Value = pos;
            BombSite.Value = site != null ? site.Label : "?";
            _bombExplodeAt = Time.time + BombSeconds;
            BombSecondsLeft.Value = Mathf.CeilToInt(BombSeconds);
            p.Weapon?.AddCreditsServer(PlantReward);
            Plants++;
            Debug.Log($"[Match] {p.PlayerName.Value} pose la charge sur le site {BombSite.Value}");
            BombEventClientRpc(1, pos, p.PlayerName.Value);
        }

        private void DefuseBomb(NetworkPlayerController2D p)
        {
            Bomb.Value = BombPhase.Defused;
            p.Weapon?.AddCreditsServer(DefuseReward);
            Defuses++;
            Debug.Log($"[Match] {p.PlayerName.Value} désamorce la charge");
            BombEventClientRpc(2, BombPos.Value, p.PlayerName.Value);
            DeclareRoundWinner(p.TeamId.Value, RoundEndReason.BombDefused);
        }

        private void ExplodeBomb()
        {
            Bomb.Value = BombPhase.Exploded;
            Explosions++;
            Debug.Log($"[Match] La charge explose sur le site {BombSite.Value}");
            BombEventClientRpc(3, BombPos.Value, "");
            DeclareRoundWinner(AttackingTeam.Value, RoundEndReason.BombExploded);
        }

        [ClientRpc]
        private void BombEventClientRpc(int kind, Vector2 pos, FixedString64Bytes who)
        {
            BombVisual.OnEvent(kind, pos, who.ToString());
        }

        [ClientRpc]
        private void HalftimeClientRpc(int attackingTeam)
        {
            HalftimeAnnounced = attackingTeam;
        }

        /// <summary>Dernière mi-temps annoncée (équipe qui attaque désormais) ; -1 = aucune.</summary>
        public static int HalftimeAnnounced = -1;

        private float TeamHealthRatio(int team)
        {
            float sum = 0f;
            int n = 0;
            foreach (var p in _players.Values)
            {
                if (p.TeamId.Value != team) continue;
                n++;
                if (p.IsAlive.Value) sum += p.Health.Value / (float)Mathf.Max(1, p.MaxHealth);
            }
            return n > 0 ? sum / n : 0f;
        }

        private void CheckRoundElimination()
        {
            bool team0Alive = HasAlivePlayer(0);
            bool team1Alive = HasAlivePlayer(1);

            if (team0Alive && team1Alive) return;

            DeclareRoundWinner(team0Alive ? 0 : 1, RoundEndReason.Elimination);
        }

        private void LogRoundEnd(string reason)
        {
            int fired = Breachline.Combat.NetworkWeapon2D.PelletsFired - _pelletsFiredAtStart;
            int hit = Breachline.Combat.NetworkProjectile2D.PelletsHit - _pelletsHitAtStart;
            float duration = Time.time - _prepEnd;
            string contact = _firstContactTime >= 0f ? $"{_firstContactTime:0.0}s" : "aucun";
            Debug.Log($"[Match] Fin de manche {CurrentRound.Value} : {reason}, durée {duration:0.0}s, premier contact {contact}, précision {hit}/{fired}");
        }

        private void DeclareRoundWinner(int winnerTeam, RoundEndReason reason)
        {
            int loserTeam = winnerTeam == 0 ? 1 : 0;
            LastRoundEnd.Value = reason;

            if (winnerTeam == 0) Team0Score.Value++;
            else Team1Score.Value++;
            // Or de fin de manche : victoire, ou défaite + bonus de série de défaites
            if (winnerTeam == 0) _lossStreak0 = 0; else _lossStreak1 = 0;
            int streak = loserTeam == 0 ? ++_lossStreak0 : ++_lossStreak1;
            int bonus = Mathf.Min(streak * LossStreakBonus, 900);
            LastLossBonusApplied = bonus;
            int lossPay = LossReward + bonus;
            foreach (var p in _players.Values)
                p.Weapon?.AddCreditsServer(p.TeamId.Value == winnerTeam ? WinReward : lossPay);
            Debug.Log($"[Économie] Victoire +{WinReward} or, défaite +{lossPay} or");
            Debug.Log($"[Match] Manche {CurrentRound.Value} gagnée par l'équipe {(winnerTeam == 0 ? "BLEUE" : "ROUGE")} ({Team0Score.Value}-{Team1Score.Value})");
            LogRoundEnd(reason == RoundEndReason.BombExploded ? $"charge explosée ({BombSite.Value})" : reason == RoundEndReason.BombDefused ? "charge désamorcée"
                : reason == RoundEndReason.Capture ? $"capture du site {LastCapturedSite.Value}" : reason == RoundEndReason.Timeout ? "temps écoulé" : "élimination");

            _pendingMatchOver = Team0Score.Value >= roundsToWinMatch || Team1Score.Value >= roundsToWinMatch;
            _pendingLoser = loserTeam;
            _roundEndAt = Time.time + roundEndPauseSeconds;
            RoundEnding.Value = true;
        }

        private void StartCardDraftServer(int losingTeam)
        {
            _losingTeamForDraft = losingTeam;
            _draftedClients.Clear();
            _draftEndTime = Time.time + cardDraftTimeoutSeconds;

            var options = OverclockCardCatalog.PickRandomOptions(3);
            _offeredCardIds = options.ConvertAll(c => c.Id);

            Phase.Value = MatchPhase.CardDraft;
            OfferCardsClientRpc(losingTeam, string.Join(",", _offeredCardIds));
        }

        [ClientRpc]
        private void OfferCardsClientRpc(int losingTeam, string commaSeparatedCardIds)
        {
            ClientDraftTeam = losingTeam;
            ClientOfferedCardIds = string.IsNullOrEmpty(commaSeparatedCardIds)
                ? System.Array.Empty<string>()
                : commaSeparatedCardIds.Split(',');
            OnDraftOffered?.Invoke();
        }

        [ServerRpc(RequireOwnership = false)]
        public void SubmitCardPickServerRpc(string cardId, ServerRpcParams rpcParams = default)
        {
            if (Phase.Value != MatchPhase.CardDraft) return;

            ulong senderId = rpcParams.Receive.SenderClientId;
            if (!_players.TryGetValue(senderId, out var player)) return;
            if (player.TeamId.Value != _losingTeamForDraft) return;
            if (_draftedClients.Contains(senderId)) return;
            if (!_offeredCardIds.Contains(cardId)) return;

            var card = OverclockCardCatalog.GetById(cardId);
            if (card == null) return;

            _draftedClients.Add(senderId);
            var updated = OverclockCardCatalog.ApplyCard(player.Modifiers, card);
            player.ApplyModifiersServer(updated);

            if (_draftedClients.Count >= CountTeam(_losingTeamForDraft))
            {
                StartNextRoundServer();
            }
        }

        /// <summary>Crée un bot serveur dans l'équipe donnée.</summary>
        private void SpawnAiServer(int team)
        {
            var prefab = NetworkManager.NetworkConfig.PlayerPrefab;
            if (prefab == null) return;
            var go = Instantiate(prefab);
            var ctrl = go.GetComponent<NetworkPlayerController2D>();
            string botName = $"Bot {BotNames[_botCounter % BotNames.Length]}";
            _botCounter++;
            ctrl.MarkAiServer(botName, 0, team); // couleur d'équipe : lisible en 5v5
            go.GetComponent<NetworkObject>().Spawn(true);
            _players[AiKeyBase + (ulong)_botCounter] = ctrl;
        }

        /// <summary>Bouton « ajouter un bot » (salon en attente) : bot serveur dans l'équipe la moins remplie.</summary>
        public void AddBotServer()
        {
            if (!IsServer || Phase.Value != MatchPhase.WaitingForPlayers) return;
            SpawnAiServer(CountTeam(0) <= CountTeam(1) ? 0 : 1);
            if (_players.Count >= 2) StartMatchServer();
        }

        /// <summary>Returns true while no match is being played, so the round loop has nothing to do.</summary>
        private bool UpdateWaitingRoomServer()
        {
            if (Phase.Value == MatchPhase.WaitingForPlayers)
            {
                int ready = 0;
                foreach (var p in _players.Values) if (p.IsReady.Value) ready++;
                if (!WaitingRoom.ShouldStart(_players.Count, ready, TeamSize.Value)) return true;
                BalanceTeamsServer();
                StartMatchServer();
                return true;
            }
            if (MatchInProgress && !_pendingMatchOver)
            {
                int loser = _forfeit.Update(CountTeam(0), CountTeam(1), Time.time);
                if (loser >= 0) ForfeitServer(loser);
            }
            if (_players.Count == 0)
            {
                if (_pendingMatchOver) SendReportServer(); // everyone left right after the last round
                ReturnToWaitingRoomServer();
                return true;
            }
            if (Phase.Value != MatchPhase.MatchOver) return false;
            int left = Mathf.Max(0, Mathf.CeilToInt(_rematchAt - Time.time));
            if (RematchSecondsLeft.Value != left) RematchSecondsLeft.Value = left;
            if (left == 0) ReturnToWaitingRoomServer();
            return true;
        }

        /// <summary>The other team wins with the score of a won match, so the result reads as a normal victory.</summary>
        private void ForfeitServer(int loser)
        {
            Debug.Log($"[Match] Team {loser} forfeits: nobody left in it");
            LastRoundEnd.Value = RoundEndReason.Forfeit;
            if (loser == 0) Team1Score.Value = roundsToWinMatch; else Team0Score.Value = roundsToWinMatch;
            EndMatchServer();
        }

        private void EndMatchServer()
        {
            _roundEndAt = -1f;
            _pendingMatchOver = false;
            Phase.Value = MatchPhase.MatchOver;
            LogMovementChecks();
            SendReportServer();
            _rematchAt = Time.time + WaitingRoom.RematchDelaySeconds;
        }

        /// <summary>Shows in the server log how close honest players come to the limit, before tightening it further.</summary>
        private static void LogMovementChecks()
        {
            float peak = 0f, burst = 0f;
            foreach (var player in NetworkPlayerController2D.AllPlayers)
            {
                if (player == null) continue;
                peak = Mathf.Max(peak, player.PeakMovementLead);
                burst = Mathf.Max(burst, player.PeakMovementBurst);
            }
            Debug.Log($"[AntiCheat] So far: {NetworkPlayerController2D.MovementCorrections} player(s) moved back, {NetworkPlayerController2D.MovementKicks} removed, largest lead {peak:0.00} of {MovementGuard.MaxLead:0.00}, largest burst x{burst:0.00} of {MovementGuard.BurstLimit:0.00}");
        }

        /// <summary>Players leaving the waiting room can empty one side: even the teams out before the first round.</summary>
        private void BalanceTeamsServer()
        {
            int team0 = CountTeam(0), team1 = CountTeam(1);
            int toMove = WaitingRoom.PlayersToMove(team0, team1);
            int from = team0 > team1 ? 0 : 1;
            foreach (var p in _players.Values)
            {
                if (toMove == 0) break;
                if (p.TeamId.Value != from) continue;
                p.TeamId.Value = 1 - from;
                toMove--;
            }
        }

        /// <summary>
        /// Dedicated server: remembers a verified player of the current match. A player who leaves early stays in
        /// the report and gets the result of the team, so quitting does not erase a defeat.
        /// </summary>
        private void AddToReportServer(ulong clientId, NetworkPlayerController2D player)
        {
            if (VextAccountGate.TryGetUserId(clientId, out string userId)) _report.Add(userId, player.TeamId.Value);
        }

        private void SendReportServer()
        {
            string json = _report.Finish(Team0Score.Value, Team1Score.Value);
            if (json != null) _ = Breachline.Vext.VextBridge.ReportServerMatchAsync(json);
        }

        private void ReturnToWaitingRoomServer()
        {
            _report.Cancel();
            _returning.Clear();
            _roundEndAt = -1f;
            _pendingMatchOver = false;
            RoundEnding.Value = false;
            Team0Score.Value = 0;
            Team1Score.Value = 0;
            CurrentRound.Value = 0;
            RematchSecondsLeft.Value = 0;
            PrepSecondsLeft.Value = 0;
            RoundSecondsLeft.Value = 0;
            SitesLockedFor.Value = 0;
            Bomb.Value = BombPhase.None;
            BombSecondsLeft.Value = 0;
            BombSite.Value = "";
            CaptureA.Value = 0f;
            CaptureB.Value = 0f;
            ContestedA.Value = false;
            ContestedB.Value = false;
            Phase.Value = MatchPhase.WaitingForPlayers;
            foreach (var p in _players.Values)
            {
                p.IsReady.Value = false;
                p.SetActionServer(0, 0f);
            }
            SpawnPlayersServer();
            Debug.Log($"[Match] Back to the waiting room ({_players.Count} players)");
        }

        /// <summary>Début de partie : or de départ, armes remises à zéro.</summary>
        private void StartMatchServer()
        {
            _lossStreak0 = _lossStreak1 = 0;
            _halftimeDone = false;
            AttackingTeam.Value = 0;
            if (TeamSize.Value == 0) TeamSize.Value = Mathf.Max(CountTeam(0), CountTeam(1));
            ArenaLayout.Apply(TeamSize.Value);
            foreach (var p in _players.Values) p.Weapon?.ResetEconomyServer(StartCredits);
            _report.Begin();
            _returning.Clear();
            _forfeit.Reset();
            StartNextRoundServer();
        }

        private void StartNextRoundServer()
        {
            _roundEndAt = -1f;
            RoundEnding.Value = false;
            // Mi-temps : les camps s'inversent, l'économie repart de zéro
            if (!_halftimeDone && CurrentRound.Value > 0 && CurrentRound.Value >= HalfRounds)
            {
                _halftimeDone = true;
                AttackingTeam.Value = 1 - AttackingTeam.Value;
                _lossStreak0 = _lossStreak1 = 0;
                foreach (var p in _players.Values) p.Weapon?.ResetEconomyServer(StartCredits);
                _returning.ResetEconomy(StartCredits);
                Halftimes++;
                Debug.Log($"[Match] Mi-temps : changement de camp — l'équipe {(AttackingTeam.Value == 0 ? "BLEUE" : "ROUGE")} attaque");
                HalftimeClientRpc(AttackingTeam.Value);
            }
            Bomb.Value = BombPhase.None;
            BombSecondsLeft.Value = 0;
            BombSite.Value = "";
            foreach (var p in _players.Values) p.SetActionServer(0, 0f);
            foreach (var kvp in _players) AddToReportServer(kvp.Key, kvp.Value); // only those who play at least one round
            _prepEnd = Time.time + buySeconds;
            foreach (var p in _players.Values) p.Weapon?.BeginBuyPhaseServer();
            _roundDeadline = _prepEnd + RoundDuration;
            _sitesOpenAt = _prepEnd + UnlockDelay;
            SitesLockedFor.Value = Mathf.CeilToInt(UnlockDelay);
            _firstContactTime = -1f;
            _pelletsFiredAtStart = Breachline.Combat.NetworkWeapon2D.PelletsFired;
            _pelletsHitAtStart = Breachline.Combat.NetworkProjectile2D.PelletsHit;
            PrepSecondsLeft.Value = Mathf.CeilToInt(buySeconds);
            RoundSecondsLeft.Value = Mathf.CeilToInt(RoundDuration);
            CaptureA.Value = 0f;
            CaptureB.Value = 0f;
            ContestedA.Value = false;
            ContestedB.Value = false;
            CurrentRound.Value++;
            Phase.Value = MatchPhase.PlayingRound;
            Debug.Log($"[Match] Début de la manche {CurrentRound.Value} ({_players.Count} joueurs)");
            SpawnPlayersServer();
        }

        private void SpawnPlayersServer()
        {
            int idx0 = 0;
            int idx1 = 0;
            var taken = new System.Collections.Generic.List<Vector2>();
            foreach (var kvp in _players)
            {
                var p = kvp.Value;
                Vector2 spawn = Vector2.zero;
                // Position tirée au hasard dans la zone du camp (on ne choisit pas son point de départ)
                if (TryRandomCampSpawn(p.TeamId.Value, taken, out Vector2 rnd))
                {
                    taken.Add(rnd);
                    p.ResetForRoundServer(rnd);
                    continue;
                }
                if (p.TeamId.Value == 0 && team0Spawns != null && team0Spawns.Length > 0)
                {
                    spawn = team0Spawns[idx0++ % team0Spawns.Length].position;
                }
                else if (p.TeamId.Value == 1 && team1Spawns != null && team1Spawns.Length > 0)
                {
                    spawn = team1Spawns[idx1++ % team1Spawns.Length].position;
                }
                else
                {
                    spawn = p.TeamId.Value == 0 ? new Vector2(-8f, idx0++ * 2f) : new Vector2(8f, idx1++ * 2f);
                }

                p.ResetForRoundServer(spawn);
            }
        }

        /// <summary>Zone de camp de l'équipe (rectangle au sol de la carte), ou null.</summary>
        public static Bounds? CampBounds(int team)
        {
            var go = GameObject.Find(team == 0 ? "Floor_BlueSpawn" : "Floor_RedSpawn");
            if (go == null) return null;
            var r = go.GetComponent<Renderer>();
            return r != null ? r.bounds : (Bounds?)null;
        }

        /// <summary>Compteur (auto-test) : joueurs apparus hors de leur camp.</summary>
        public static int SpawnsOutsideCamp;

        private static bool TryRandomCampSpawn(int team, System.Collections.Generic.List<Vector2> taken, out Vector2 pos)
        {
            pos = Vector2.zero;
            var b = CampBounds(team);
            if (b == null) return false;
            var bb = b.Value;
            for (int i = 0; i < 60; i++)
            {
                var c = new Vector2(Random.Range(bb.min.x + 1f, bb.max.x - 1f), Random.Range(bb.min.y + 1f, bb.max.y - 1f));
                if (Physics2D.OverlapCircle(c, 0.65f, 1 << 8) != null) continue;
                bool close = false;
                foreach (var t in taken) if ((t - c).sqrMagnitude < 1.6f * 1.6f) { close = true; break; }
                if (close && i < 45) continue;
                pos = c;
                return true;
            }
            return false;
        }

        private int CountTeam(int teamId)
        {
            int count = 0;
            foreach (var p in _players.Values)
            {
                if (p.TeamId.Value == teamId) count++;
            }
            return count;
        }

        private bool HasAlivePlayer(int teamId)
        {
            foreach (var p in _players.Values)
            {
                if (p.TeamId.Value == teamId && p.IsAlive.Value) return true;
            }
            return false;
        }
    }
}
