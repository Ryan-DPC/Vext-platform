using Breachline.Cards;
using Breachline.Vext;
using Breachline.Vision;
using Unity.Collections;
using Unity.Netcode;
using UnityEngine;
using UnityEngine.InputSystem;

namespace Breachline.Player
{
    [RequireComponent(typeof(Rigidbody2D), typeof(Collider2D))]
    public class NetworkPlayerController2D : NetworkBehaviour
    {
        // Rythme tactique (lent) : on court pour se déplacer, on marche (Maj) pour rester silencieux,
        // et on s'arrête pour tirer juste.
        [Header("Movement")]
        // Vue du dessus = jeu lent : on traverse la carte en ~20 s en courant, la marche est deux fois plus lente.
        [SerializeField] private float runSpeedSlow = 3.1f;
        [SerializeField] private float walkSpeedSlow = 1.5f;
        [Tooltip("Accélération (u/s²) : la course a de l'inertie, la marche répond plus vite")]
        [SerializeField] private float runAccel = 7f;
        [SerializeField] private float walkAccel = 12f;
        [SerializeField] private float stopDecel = 16f;
        [SerializeField] private float dashSpeed = 11f;
        [SerializeField] private float dashDuration = 0.18f;
        [Tooltip("Délai entre deux dashs")]
        [SerializeField] private float dashCooldown = 2.5f;
        [Tooltip("Dashs disponibles par manche")]
        [SerializeField] private int dashesPerRound = 2;
        [Header("Coller au mur")]
        [SerializeField] private float hugRange = 1.05f;
        [Tooltip("Distance de décalage au bout d'un mur (on dépasse juste assez pour voir)")]
        [SerializeField] private float peekDistance = 0.6f;
        [SerializeField] private int baseHealth = Breachline.Balance.BalanceSimulator.BaseHealth;

        public float RunSpeed => runSpeedSlow * _modifiers.MoveSpeedMultiplier * SlowFactor * WeaponMoveMult;
        public float WalkSpeed => walkSpeedSlow * _modifiers.MoveSpeedMultiplier * SlowFactor * WeaponMoveMult;
        public float BaseRunSpeed => runSpeedSlow * _modifiers.MoveSpeedMultiplier * WeaponMoveMult;
        /// <summary>Arme lourde en main = plus lent (sniper 0,8 ; fusil 0,92).</summary>
        public float WeaponMoveMult { get { var w = Weapon; if (w == null) return 1f; float m = w.CurrentWeapon.MoveSpeedMult; return m > 0f ? m : 1f; } }
        private int _dashesLeft;
        public int DashesLeft => _dashesLeft;
        public int DashesPerRound => dashesPerRound;
        /// <summary>Dashs utilisés dans la manche (auto-test).</summary>
        public int DashesUsedThisRound { get; private set; }
        private bool _walking;

        /// <summary>Phase de préparation : on peut viser mais ni bouger ni tirer.</summary>
        public static bool Frozen => Breachline.Game.MatchManager2v2.Instance != null
                                     && (Breachline.Game.MatchManager2v2.Instance.PrepSecondsLeft.Value > 0
                                         || Breachline.Game.MatchManager2v2.Instance.RoundEnding.Value);

        /// <summary>0 = immobile, 1 = course, >1 = dash. Sert à la dispersion des tirs (joueur local).</summary>
        public float MovementFactor
        {
            get
            {
                if (_rb == null) return 0f;
                if (_dashTimer > 0f) return 1.4f;
                if (_hugging || _leanActive) return 0f; // appuyé contre le mur / décalé : visée stable
                return Mathf.Clamp01(_rb.linearVelocity.magnitude / Mathf.Max(0.1f, RunSpeed));
            }
        }

        /// <summary>Vrai si ce joueur voit ce point (cône + perception rapprochée). Utilisable côté serveur.</summary>
        public bool CanSee(Vector2 point) => visionCone != null && visionCone.CanSeePoint(point);
        public float ViewDistance => visionCone != null ? visionCone.ViewDistance : 14f;

        [Header("References")]
        [SerializeField] private FieldOfView2D visionCone;

        public readonly NetworkVariable<int> TeamId = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        public readonly NetworkVariable<int> Health = new NetworkVariable<int>(
            100, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        public readonly NetworkVariable<bool> IsAlive = new NetworkVariable<bool>(
            true, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        public readonly NetworkVariable<int> SkinIndex = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        public readonly NetworkVariable<FixedString64Bytes> PlayerName = new NetworkVariable<FixedString64Bytes>(
            "Operator", NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        /// <summary>Dedicated server waiting room: this player is ready to start.</summary>
        public readonly NetworkVariable<bool> IsReady = new NetworkVariable<bool>(
            false, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        [ServerRpc]
        public void SetReadyServerRpc(bool ready)
        {
            var match = Breachline.Game.MatchManager2v2.Instance;
            if (match != null && match.InWaitingRoom) IsReady.Value = ready;
        }

        /// <summary>Bot piloté par le serveur (complète les équipes en 3v3 / 4v4 / 5v5).</summary>
        public readonly NetworkVariable<bool> IsAi = new NetworkVariable<bool>(
            false, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        /// <summary>Repéré par l'équipe adverse jusqu'à (temps serveur) : visible pour toute l'équipe qui l'a repéré.</summary>
        public readonly NetworkVariable<double> SpottedUntil = new NetworkVariable<double>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);
        /// <summary>Aveuglé par une flash jusqu'à (temps serveur).</summary>
        public readonly NetworkVariable<double> BlindUntil = new NetworkVariable<double>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);
        /// <summary>Ralenti après avoir été touché jusqu'à (temps serveur).</summary>
        public readonly NetworkVariable<double> SlowUntil = new NetworkVariable<double>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        /// <summary>Action en cours (serveur) : 0 = rien, 1 = pose de la charge, 2 = désamorçage ; progression 0..1.</summary>
        public readonly NetworkVariable<int> ActionKind = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);
        public readonly NetworkVariable<float> ActionProgress = new NetworkVariable<float>(
            0f, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);
        /// <summary>Touche d'action maintenue (connu du serveur).</summary>
        public bool InteractHeld { get; private set; }
        private bool _interactSent;

        /// <summary>Progression exacte (serveur) ; la variable réseau n'est mise à jour que par pas de 1 %.</summary>
        public float ActionProgressServer { get; private set; }

        public void SetActionServer(int kind, float progress)
        {
            if (!IsServer) return;
            ActionProgressServer = kind == 0 ? 0f : Mathf.Max(0f, progress);
            if (ActionKind.Value != kind) ActionKind.Value = kind;
            if (progress <= 0f) { if (ActionProgress.Value != 0f) ActionProgress.Value = 0f; }
            else if (Mathf.Abs(ActionProgress.Value - progress) >= 0.01f) ActionProgress.Value = progress;
        }

        /// <summary>Maintenir / relâcher la touche d'action (G) : poser ou désamorcer.</summary>
        public void SetInteract(bool held)
        {
            if (IsServer) { InteractHeld = held; return; }
            if (held == _interactSent) return;
            _interactSent = held;
            SetInteractServerRpc(held);
        }

        [ServerRpc]
        private void SetInteractServerRpc(bool held) => InteractHeld = held;

        // ---- Pings d'équipe ----
        private float _nextPingTime;
        public static int PingsSent;

        public void RequestPing(int kind, Vector2 pos)
        {
            if (IsServer) PingServer(kind, pos);
            else PingServerRpc(kind, pos);
        }

        [ServerRpc]
        private void PingServerRpc(int kind, Vector2 pos) => PingServer(kind, pos);

        public void PingServer(int kind, Vector2 pos)
        {
            if (!IsServer || Time.time < _nextPingTime) return;
            _nextPingTime = Time.time + 0.5f;
            PingsSent++;
            PingClientRpc(Mathf.Clamp(kind, 0, Breachline.UI.PingSystem.KindCount - 1), pos, TeamId.Value);
        }

        [ClientRpc]
        private void PingClientRpc(int kind, Vector2 pos, int team)
        {
            if (Local == null || Local.TeamId.Value != team) return; // seulement pour l'équipe
            Breachline.UI.PingSystem.Show(kind, pos, PlayerName.Value.ToString());
        }

        private double NetNow => NetworkManager != null ? NetworkManager.ServerTime.Time : 0d;
        public bool IsSpotted => NetNow < SpottedUntil.Value;
        public bool IsBlind => NetNow < BlindUntil.Value;
        public bool IsSlowed => NetNow < SlowUntil.Value;
        /// <summary>Intensité de l'aveuglement (1 = écran blanc, s'estompe sur la dernière seconde).</summary>
        public float Blind01 => Mathf.Clamp01((float)(BlindUntil.Value - NetNow) / 0.9f);
        private float SlowFactor => IsSlowed ? HitSlowFactor : 1f;

        public const float SpotSeconds = 2f;
        public const float HitSlowSeconds = 0.6f;
        public const float HitSlowFactor = 0.55f;
        /// <summary>Compteurs (auto-test).</summary>
        public static int SpotEvents, CoverSpots, HitSlows;

        public void SpotServer(float seconds)
        {
            if (!IsServer || !IsAlive.Value) return;
            if (!IsSpotted) SpotEvents++;
            SpottedUntil.Value = System.Math.Max(SpottedUntil.Value, NetNow + seconds);
        }

        public void BlindServer(float seconds)
        {
            if (!IsServer || !IsAlive.Value) return;
            BlindUntil.Value = System.Math.Max(BlindUntil.Value, NetNow + seconds);
        }

        public int ObstacleMaskValue => visionCone != null ? (int)visionCone.ObstacleMask : Physics2D.DefaultRaycastLayers;
        /// <summary>Portée de l'arme en main (pour la caméra : ne rétrécit pas quand on est aveuglé).</summary>
        public float WeaponViewDistance => Weapon != null ? Weapon.CurrentWeapon.VisionRange : ViewDistance;

        /// <summary>Joueur humain contrôlé sur cette machine.</summary>
        public bool IsLocalHuman => IsOwner && !IsAi.Value;
        /// <summary>Piloté par l'IA : bot serveur, ou joueur local en pilote automatique (auto-test, bot ami).</summary>
        public bool UsesBotBrain => IsAi.Value || (IsLocalHuman && VextBridge.Config.AutoPilot);

        private Breachline.Combat.NetworkWeapon2D _weapon;
        public Breachline.Combat.NetworkWeapon2D Weapon => _weapon != null ? _weapon : (_weapon = GetComponent<Breachline.Combat.NetworkWeapon2D>());

        /// <summary>À appeler sur le serveur avant Spawn() pour créer un bot.</summary>
        public void MarkAiServer(string botName, int skin, int team)
        {
            // Écrit dans les NetworkVariables au moment du spawn (OnNetworkSpawn), pas avant
            _pendingAi = true;
            _pendingAiName = botName;
            _pendingAiSkin = skin;
            _pendingAiTeam = team;
        }

        private bool _pendingAi;
        private string _pendingAiName;
        private int _pendingAiSkin, _pendingAiTeam;

        private Rigidbody2D _rb;
        private SpriteRenderer _spriteRenderer;
        private Camera _mainCam;
        private PlayerModifiers _modifiers = PlayerModifiers.Default;

        private Vector2 _moveInput;
        private float _dashTimer;
        private float _dashCooldownTimer;
        private Vector2 _dashDir;

        public PlayerModifiers Modifiers => _modifiers;
        public int MaxHealth => Mathf.Max(25, Breachline.Balance.BalanceSimulator.BaseHealth + _modifiers.MaxHealthBonus);

        /// <summary>Le joueur contrôlé sur cette machine (null dans le menu).</summary>
        public static NetworkPlayerController2D Local { get; private set; }

        private float _flashUntil;
        private const int AliveSortingOrder = 4;
        private const int DeadSortingOrder = 2;

        public static readonly System.Collections.Generic.List<NetworkPlayerController2D> AllPlayers =
            new System.Collections.Generic.List<NetworkPlayerController2D>();

        private void Awake()
        {
            _rb = GetComponent<Rigidbody2D>();
            _spriteRenderer = GetComponent<SpriteRenderer>();
            _rb.gravityScale = 0f;
            _rb.freezeRotation = true;
        }

        public override void OnNetworkSpawn()
        {
            if (IsServer && _pendingAi)
            {
                IsAi.Value = true;
                PlayerName.Value = _pendingAiName;
                SkinIndex.Value = _pendingAiSkin;
                TeamId.Value = _pendingAiTeam;
            }
            else if (IsServer && Breachline.Game.VextAccountGate.TryGetUsername(OwnerClientId, out string verified))
            {
                PlayerName.Value = SanitizePlayerName(verified, $"Player_{OwnerClientId}");
            }
            // Set before the spawn is sent: clients would otherwise see the player alive, then dying
            if (IsServer && Breachline.Game.MatchManager2v2.Instance != null && Breachline.Game.MatchManager2v2.Instance.RoundUnderway) WaitForNextRoundServer();
            if (!AllPlayers.Contains(this)) AllPlayers.Add(this);
            TeamId.OnValueChanged += OnTeamChanged;
            SkinIndex.OnValueChanged += OnSkinChanged;
            Health.OnValueChanged += OnHealthChanged;
            IsAlive.OnValueChanged += OnAliveChanged;
            ApplyTeamColor(TeamId.Value);
            SetBodyEnabled(IsAlive.Value); // no change event for a player who is already dead when we join
            if (!Application.isBatchMode) Breachline.UI.PlayerOverheadUI.Attach(this);

            if (IsLocalHuman)
            {
                Local = this;
                _mainCam = Camera.main;
                if (visionCone != null) visionCone.gameObject.SetActive(true);
                int savedSkin = PlayerPrefs.GetInt("vext_skin_idx", 0);
                SelectSkinServerRpc(savedSkin);

                string vextName = !string.IsNullOrEmpty(VextBridge.Config.Username)
                    ? VextBridge.Config.Username
                    : $"Player_{OwnerClientId}";
                SetPlayerNameServerRpc(vextName);
            }
            else if (visionCone != null)
            {
                visionCone.gameObject.SetActive(false);
            }
        }

        public override void OnNetworkDespawn()
        {
            AllPlayers.Remove(this);
            TeamId.OnValueChanged -= OnTeamChanged;
            SkinIndex.OnValueChanged -= OnSkinChanged;
            Health.OnValueChanged -= OnHealthChanged;
            IsAlive.OnValueChanged -= OnAliveChanged;
            if (Local == this) Local = null;
        }

        // ---- Retours visuels (tous les clients) ----
        private void OnHealthChanged(int previous, int current)
        {
            if (current >= previous || Application.isBatchMode) return;
            bool seen = IsLocalHuman || (_spriteRenderer != null && _spriteRenderer.enabled);
            if (!seen) return;
            _flashUntil = Time.time + 0.09f;
            if (_spriteRenderer != null) _spriteRenderer.color = Color.white;
            Breachline.UI.DamagePopup.Spawn(GetInstanceID(), transform.position, previous - current, IsLocalHuman);
            if (IsLocalHuman) Breachline.UI.CameraFollow2D.Shake(0.12f + 0.004f * (previous - current));
        }

        private void OnAliveChanged(bool previous, bool alive)
        {
            ApplyTeamColor(TeamId.Value);
            // Mort : le corps disparaît et ne bloque plus ni les balles ni les déplacements
            SetBodyEnabled(alive);
            if (!alive && _spriteRenderer != null) _spriteRenderer.enabled = false;
            if (!alive && !Application.isBatchMode)
            {
                bool seen = IsLocalHuman || (_spriteRenderer != null && _spriteRenderer.enabled);
                if (seen) Breachline.Audio.Sfx.PlayAt(Breachline.Audio.SfxId.Death, transform.position);
                if (seen) Breachline.Combat.BulletImpactVFX.SpawnDeath(transform.position, OperatorSkins.ResolveColor(SkinIndex.Value, TeamId.Value));
                if (IsLocalHuman) Breachline.UI.CameraFollow2D.Shake(0.35f);
            }
        }

        private void SetBodyEnabled(bool enabled)
        {
            foreach (var col in GetComponents<Collider2D>()) col.enabled = enabled;
        }

        private void OnTeamChanged(int _, int newTeam)
        {
            ApplyTeamColor(newTeam);
        }

        private void OnSkinChanged(int _, int newSkin)
        {
            ApplyTeamColor(TeamId.Value);
        }

        [ServerRpc]
        public void SelectSkinServerRpc(int skinIndex)
        {
            SkinIndex.Value = Mathf.Clamp(skinIndex, 0, OperatorSkins.All.Count - 1);
        }

        [ServerRpc]
        public void SetPlayerNameServerRpc(string playerName)
        {
            // On a dedicated server the name comes from the verified account, not from the client
            if (Breachline.Game.VextAccountGate.TryGetUsername(OwnerClientId, out string verified)) playerName = verified;
            PlayerName.Value = SanitizePlayerName(playerName, $"Player_{OwnerClientId}");
        }

        /// <summary>Longest name in UTF-8 bytes that fits a FixedString64Bytes (61 bytes of payload).</summary>
        public const int MaxPlayerNameBytes = 61;
        public const int MaxPlayerNameChars = 24;

        /// <summary>
        /// Name shown to every player: no rich-text tags (a name such as "&lt;size=200&gt;" would hijack the HUD),
        /// no control characters, at most <see cref="MaxPlayerNameChars"/> visible characters (an emoji counts as one) and never more bytes than
        /// the network field holds (a longer UTF-8 name made the assignment throw on the server).
        /// </summary>
        public static string SanitizePlayerName(string raw, string fallback)
        {
            if (string.IsNullOrWhiteSpace(raw)) return fallback;
            var sb = new System.Text.StringBuilder(raw.Length);
            int bytes = 0;
            int chars = 0;
            var e = System.Globalization.StringInfo.GetTextElementEnumerator(raw.Trim());
            while (e.MoveNext() && chars < MaxPlayerNameChars)
            {
                string element = e.GetTextElement();
                char first = element[0];
                if (first == '<' || first == '>' || char.IsControl(first)) continue;
                int size = System.Text.Encoding.UTF8.GetByteCount(element);
                if (bytes + size > MaxPlayerNameBytes) break;
                sb.Append(element);
                bytes += size;
                chars++;
            }
            string safe = sb.ToString().Trim();
            return safe.Length == 0 ? fallback : safe;
        }

        private void ApplyTeamColor(int teamId)
        {
            if (_spriteRenderer == null) return;
            Color c = OperatorSkins.ResolveColor(SkinIndex.Value, teamId);
            if (!IsAlive.Value)
            {
                // Corps au sol : grisé, sous le brouillard
                float g = (c.r + c.g + c.b) / 3f * 0.6f;
                c = new Color(g, g, g, 0.55f);
            }
            _spriteRenderer.color = c;
            _spriteRenderer.sortingOrder = IsAlive.Value ? AliveSortingOrder : DeadSortingOrder;
        }

        public void ApplyModifiersServer(PlayerModifiers mods)
        {
            if (!IsServer) return;
            _modifiers = mods;
            ApplyModifiersClientRpc(mods.MoveSpeedMultiplier, mods.DamageMultiplier, mods.FireRateMultiplier,
                mods.MaxHealthBonus, mods.ExtraRicochets, mods.DashCooldownMultiplier, mods.VisionAngleBonus);
        }

        [ClientRpc]
        private void ApplyModifiersClientRpc(
            float moveMult, float dmgMult, float fireMult,
            int hpBonus, int ricochets, float dashScale, float visionBonus)
        {
            _modifiers = new PlayerModifiers
            {
                MoveSpeedMultiplier = moveMult,
                DamageMultiplier = dmgMult,
                FireRateMultiplier = fireMult,
                MaxHealthBonus = hpBonus,
                ExtraRicochets = ricochets,
                DashCooldownMultiplier = dashScale,
                VisionAngleBonus = visionBonus
            };
            if (visionCone != null)
            {
                visionCone.SetBonusAngle(visionBonus);
            }
        }

        /// <summary>Joined while a round is being played: watches it and enters at the next one.</summary>
        public void WaitForNextRoundServer()
        {
            if (!IsServer) return;
            Health.Value = 0;
            IsAlive.Value = false;
        }

        public void ResetForRoundServer(Vector2 spawnPos)
        {
            if (!IsServer) return;
            int maxHp = Mathf.Max(25, Breachline.Balance.BalanceSimulator.BaseHealth + _modifiers.MaxHealthBonus);
            Health.Value = maxHp;
            IsAlive.Value = true;
            SpottedUntil.Value = 0; BlindUntil.Value = 0; SlowUntil.Value = 0;
            Weapon?.RefillServer();
            _history.Clear();
            TeleportClientRpc(spawnPos);
            _moveGuard.GrantDashes(DashDistancePerRound); // the owner gets its dashes back too
            ExpectOwnerAt(spawnPos, false);
        }

        // ---- Movement check (server) ----
        // Positions come from the owner: the server refuses the ones a legal player cannot reach.
        private const float ArrivalRadius = 1.5f;
        private const float ArrivalTimeout = 2f;
        private const int MaxIgnoredCorrections = 5;
        private const float CampMargin = 0.5f;

        /// <summary>Counters (auto-test): players moved back by the server, players removed for ignoring it.</summary>
        public static int MovementCorrections, MovementKicks;
        /// <summary>One physics step of margin per dash, for rounding.</summary>
        private float DashDistancePerRound => dashesPerRound * dashSpeed * (dashDuration + Time.fixedDeltaTime);
        /// <summary>Largest lead of this player over the speed check, against <see cref="MovementGuard.MaxLead"/>.</summary>
        public float PeakMovementLead => _moveGuard.PeakLead;

        /// <summary>Largest sustained speed of this player, against <see cref="MovementGuard.BurstLimit"/>.</summary>
        public float PeakMovementBurst => _moveGuard.PeakBurst;

        private readonly MovementGuard _moveGuard = new MovementGuard();
        private Unity.Netcode.Components.NetworkTransform _netTransform;
        private bool _moveGuardReady, _awaitingOwner;
        private Vector2 _expectedPosition;
        private double _placedAt, _arrivalDeadline, _lastMoveCheck, _outsideCampSince = -1d;
        private int _ignoredCorrections;

        /// <summary>Server: an illegal move was refused and the owner has not gone back yet.</summary>
        public bool MovementRefused { get; private set; }

        /// <summary>The server just moved the owner: positions sent before the order arrives are not judged.</summary>
        private void ExpectOwnerAt(Vector2 position, bool refused)
        {
            _expectedPosition = position;
            _placedAt = Time.realtimeSinceStartupAsDouble;
            _arrivalDeadline = _placedAt + ArrivalTimeout;
            _awaitingOwner = true;
            _moveGuardReady = true;
            MovementRefused = refused;
            if (!refused) _ignoredCorrections = 0;
        }

        private bool HasArrived(Vector2 reported, double now)
        {
            // After a refused move, the player must really be back: not close by, on the other side of the wall
            if (MovementRefused)
                return MovementGuard.HasArrived(_expectedPosition, reported, ArrivalRadius, 0f, 0f) && WallCheck.CanWalk(_expectedPosition, reported, ObstacleMaskValue);
            return MovementGuard.HasArrived(_expectedPosition, reported, ArrivalRadius, BaseRunSpeed, (float)(now - _placedAt));
        }

        private void CheckOwnerMovement()
        {
            // Real time: after a server hitch, FixedUpdate does not replay all of the lost time
            double now = Time.realtimeSinceStartupAsDouble;
            float dt = (float)(now - _lastMoveCheck);
            _lastMoveCheck = now;
            if (IsOwner || !IsAlive.Value) return;
            // Nothing is at stake in the waiting room, where players who just joined can push each other apart
            var game = Breachline.Game.MatchManager2v2.Instance;
            if (game != null && game.Phase.Value == Breachline.Game.MatchPhase.WaitingForPlayers)
            {
                _moveGuardReady = _awaitingOwner = MovementRefused = false;
                _ignoredCorrections = 0;
                return;
            }

            // Last position received, not the interpolated one shown on screen
            if (_netTransform == null) _netTransform = GetComponent<Unity.Netcode.Components.NetworkTransform>();
            Vector2 reported = _netTransform != null ? _netTransform.GetSpaceRelativePosition(true) : transform.position;

            if (!_moveGuardReady)
            {
                if (!MovementGuard.IsFinite(reported)) return;
                _moveGuard.Reset(reported);
                _moveGuard.GrantDashes(DashDistancePerRound);
                _moveGuardReady = true;
                return;
            }
            if (InBuyPhase && CheckBuyPhasePosition(reported, now)) return;
            _outsideCampSince = -1d;
            if (_awaitingOwner)
            {
                if (HasArrived(reported, now))
                {
                    _awaitingOwner = false;
                    MovementRefused = false;
                    _ignoredCorrections = 0;
                    _moveGuard.Reset(reported);
                }
                else if (now >= _arrivalDeadline)
                {
                    // A modified client can ignore the order: insist, then remove it from the match
                    if (++_ignoredCorrections >= MaxIgnoredCorrections)
                    {
                        MovementKicks++;
                        Debug.LogWarning($"[AntiCheat] {PlayerName.Value} (client {OwnerClientId}) removed: ignores position corrections");
                        NetworkManager.DisconnectClient(OwnerClientId, "invalid movement");
                        return;
                    }
                    CorrectOwner(_expectedPosition, reported, "not back yet");
                }
                return;
            }
            Vector2 previous = _moveGuard.LastAccepted;
            bool walkable = MovementGuard.IsFinite(reported) && (reported == previous || WallCheck.CanWalk(previous, reported, ObstacleMaskValue));
            if (walkable && _moveGuard.Step(reported, BaseRunSpeed, dt)) return;
            if (Breachline.Game.VerticalPortal2D.Links(previous, reported)) { _moveGuard.Reset(reported); return; }
            CorrectOwner(_moveGuard.LastValid, reported, walkable ? _moveGuard.LastRefusal : "through a wall");
        }

        /// <summary>
        /// Buy phase: the owner clamps itself into its camp at once (a player joining late jumps there), so
        /// only the area is checked. Returns false when the map has no camp or a correction is already pending.
        /// </summary>
        private bool CheckBuyPhasePosition(Vector2 reported, double now)
        {
            var camp = Breachline.Game.MatchManager2v2.CampBounds(TeamId.Value);
            if (camp == null) return false;
            if (MovementGuard.IsInside(camp.Value, reported, CampMargin))
            {
                _outsideCampSince = -1d;
                _awaitingOwner = false;
                MovementRefused = false;
                _ignoredCorrections = 0;
                _moveGuard.Reset(reported);
                return true;
            }
            if (_awaitingOwner) return false;
            if (_outsideCampSince < 0d) _outsideCampSince = now;
            if (now - _outsideCampSince >= ArrivalTimeout)
            {
                _outsideCampSince = -1d;
                CorrectOwner(camp.Value.center, reported, "outside its camp");
            }
            return true;
        }

        private void CorrectOwner(Vector2 target, Vector2 reported, string reason)
        {
            MovementCorrections++;
            Debug.LogWarning($"[AntiCheat] {PlayerName.Value} (client {OwnerClientId}) moved back from {reported} to {target}, last accepted {_moveGuard.LastAccepted}, {reason}, speed {BaseRunSpeed:0.00} (total {MovementCorrections})");
            ExpectOwnerAt(target, true);
            CorrectPositionClientRpc(target, new ClientRpcParams { Send = new ClientRpcSendParams { TargetClientIds = new[] { OwnerClientId } } });
        }

        [ClientRpc]
        private void CorrectPositionClientRpc(Vector2 position, ClientRpcParams rpcParams = default)
        {
            if (!IsOwner) return;
            _dashTimer = 0f;
            _hugging = false; _hugToggle = false;
            _leanActive = false; _leanOffset = 0f;
            transform.position = position;
            if (_rb != null) { _rb.position = position; _rb.linearVelocity = Vector2.zero; }
        }

        [ClientRpc]
        private void TeleportClientRpc(Vector2 spawnPos)
        {
            _dashesLeft = dashesPerRound;
            DashesUsedThisRound = 0;
            _hugging = false;
            _botSmokeRound = _botFlashRound = _botSensorRound = -1;
            _botTarget = null;
            if (this == Local) DeathRecap = string.Empty;
            InteractHeld = false; _interactSent = false;
            Breachline.Combat.UtilityFx.ClearAll();
            _hugToggle = false;
            _leanActive = false; _leanOffset = 0f;
            transform.position = spawnPos;
            if (_rb != null) { _rb.position = spawnPos; _rb.linearVelocity = Vector2.zero; }
        }

        public const int KillReward = 200;

        /// <summary>Compteurs (auto-test) : dégâts absorbés par l'armure, tirs à la tête reçus.</summary>
        public static int ArmorAbsorbed, HeadshotsTaken, HeadshotKills;

        public void TakeDamageServer(int rawDamage, ulong attackerClientId = ulong.MaxValue, bool headshot = false)
        {
            if (!IsServer || !IsAlive.Value) return;
            // Manche terminée : les balles encore en vol ne comptent plus
            var mgr = Breachline.Game.MatchManager2v2.Instance;
            if (mgr != null && (mgr.RoundEnding.Value || mgr.InWaitingRoom)) return;
            // Armure : -20 % au corps (pas à la tête)
            if (!headshot && Weapon != null && Weapon.HasArmor)
            {
                int reduced = Mathf.Max(1, Mathf.RoundToInt(rawDamage * Breachline.Combat.GearCatalog.ArmorFactor));
                ArmorAbsorbed += rawDamage - reduced;
                rawDamage = reduced;
            }
            if (headshot) HeadshotsTaken++;
            int next = Mathf.Max(0, Health.Value - rawDamage);
            Health.Value = next;
            // Confirmation de touche pour le tireur (marqueur + dégâts au viseur)
            if (NetworkManager != null && NetworkManager.SpawnManager.SpawnedObjects.TryGetValue(attackerClientId, out var shooterObj))
            {
                var shooter = shooterObj.GetComponent<NetworkPlayerController2D>();
                if (shooter != null && !shooter.IsAi.Value)
                    shooter.HitConfirmClientRpc(rawDamage, headshot, next <= 0,
                        new ClientRpcParams { Send = new ClientRpcSendParams { TargetClientIds = new[] { shooter.OwnerClientId } } });
            }
            Debug.Log($"[Match] {PlayerName.Value} touché{(headshot ? " à la tête" : "")} : -{rawDamage} PV ({next} restants)");
            if (next > 0) { SlowUntil.Value = NetNow + HitSlowSeconds; HitSlows++; } // pris à découvert : on paie son placement
            if (next <= 0)
            {
                IsAlive.Value = false;
                Weapon?.OnDeathServer();
                string killerName = "?";
                int killerTeam = -1;
                string killerWeapon = "";
                int killerHp = 0;
                float killDist = 0f;
                int lesson = 0;
                // attackerClientId = NetworkObjectId du tireur (bots serveur compris)
                if (NetworkManager != null && NetworkManager.SpawnManager.SpawnedObjects.TryGetValue(attackerClientId, out var killerObj))
                {
                    var killer = killerObj.GetComponent<NetworkPlayerController2D>();
                    if (killer != null)
                    {
                        killerName = killer.PlayerName.Value.ToString();
                        killerTeam = killer.TeamId.Value;
                        if (killerTeam != TeamId.Value) killer.Weapon?.AddCreditsServer(KillReward);
                        killerWeapon = killer.Weapon != null ? killer.Weapon.CurrentWeapon.Name : "";
                        killerHp = killer.Health.Value;
                        killDist = ((Vector2)(killer.transform.position - transform.position)).magnitude;
                        // Leçon de la mort (punition lisible) : pourquoi on a perdu le duel
                        if (headshot) { lesson = 6; HeadshotKills++; }             // tir à la tête
                        else if (IsBlind) lesson = 1;                              // aveuglé
                        else if (IsSpotted) lesson = 2;                             // repéré par leur équipe
                        else if (IsRunningObserved) lesson = 3;                     // pris en pleine course
                        else if (killer.ObservedSpeed < 0.3f) lesson = 4;           // il tenait l'angle
                        else if (killer.Health.Value >= killer.MaxHealth * 0.8f) lesson = 5; // il a gagné le duel facilement
                    }
                }
                Debug.Log($"[Match] {killerName} élimine {PlayerName.Value}");
                KilledClientRpc(killerName, killerTeam, killerWeapon, killerHp, killDist, lesson);
            }
        }

        /// <summary>Dernière touche confirmée par le serveur (joueur local) : dégâts, tête, mortelle, heure.</summary>
        public static int LastHitDamage;
        public static bool LastHitHead, LastHitKill;
        public static float LastHitTime = -10f;
        public static int HitConfirms;

        [ClientRpc]
        private void HitConfirmClientRpc(int damage, bool head, bool kill, ClientRpcParams p = default)
        {
            if (!IsOwner) return;
            // Touches rapprochées : on cumule les dégâts affichés
            LastHitDamage = Time.unscaledTime - LastHitTime < 0.6f ? LastHitDamage + damage : damage;
            LastHitHead = head; LastHitKill = kill;
            LastHitTime = Time.unscaledTime;
            HitConfirms++;
        }

        /// <summary>Élimination (tueur, équipe du tueur, victime, équipe de la victime) — pour le fil des éliminations.</summary>
        public static event System.Action<string, int, string, int> OnKill;

        [ClientRpc]
        private void KilledClientRpc(FixedString64Bytes killerName, int killerTeam, FixedString64Bytes weapon, int killerHp, float distance, int lesson)
        {
            OnKill?.Invoke(killerName.ToString(), killerTeam, PlayerName.Value.ToString(), TeamId.Value);
            if (this == Local)
            {
                string why = lesson switch
                {
                    1 => "vous étiez aveuglé",
                    2 => "vous aviez été repéré par leur équipe",
                    3 => "vous couriez à découvert",
                    4 => "il tenait l'angle, immobile",
                    5 => "il a gagné le duel sans être inquiété",
                    6 => "tir à la tête — il était immobile et précis",
                    _ => ""
                };
                string w = weapon.Length > 0 ? $" ({weapon})" : "";
                DeathRecap = $"<color=#FF6A5A><b>ÉLIMINÉ</b></color> par <b>{killerName}</b>{w} à {distance:0} m — il lui restait {killerHp} PV" +
                             (why.Length > 0 ? $"\n<color=#F5C542>{why}</color>" : "");
                DeathRecapCount++;
            }
        }

        /// <summary>Récapitulatif de la dernière mort du joueur local (affiché en spectateur).</summary>
        public static string DeathRecap = string.Empty;
        public static int DeathRecapCount;

        /// <summary>Recharge du dash restante, de 1 (vient d'être utilisé) à 0 (prêt). Joueur local uniquement.</summary>
        public float DashCooldown01
        {
            get
            {
                float total = dashCooldown * _modifiers.DashCooldownMultiplier;
                return total > 0f ? Mathf.Clamp01(_dashCooldownTimer / total) : 0f;
            }
        }

        private void StartDash(Vector2 dir)
        {
            if (_dashesLeft <= 0) return;
            _dashesLeft--;
            DashesUsedThisRound++;
            _hugging = false;
            _dashDir = dir.normalized;
            _dashTimer = dashDuration;
            _dashCooldownTimer = dashCooldown * _modifiers.DashCooldownMultiplier;
            Breachline.Audio.Sfx.PlayAt(Breachline.Audio.SfxId.Dash, transform.position, 0.7f);
            NoiseSystem.Emit(transform.position, TeamId.Value, NoiseKind.Dash);
        }

        // ---- Bot stratégique (ami simulé --vext-bot, et pilote auto de l'auto-test) ----
        // Choisit un site par manche, s'y rend (course loin, marche silencieuse près du but), le tient,
        // enquête sur les bruits ennemis, et s'arrête pour tirer juste.
        private float _botStuckTimer;
        private Vector2 _botObjective;
        private int _botObjectiveRound = -1;
        private string _botObjectiveName = "-";
        public string BotObjectiveName => _botObjectiveName;
        private float _botAvoidSign = 1f;
        private float _botNextScan;
        private float _botScanAngle;
        private float _botStrafeUntil;
        private Vector2 _botStrafeDir;
        private float _botNextLog;

        private int _botBoughtRound = -1;
        private int _botSmokeRound = -1, _botFlashRound = -1, _botSensorRound = -1;
        private float _botLookAwayUntil;
        private Vector2 _botLookAway;

        /// <summary>
        /// Achat du bot selon son or : gros budget = fusil / précision / lourde, moyen = PM / pompe,
        /// petit = pistolet ou économie (on garde l'argent).
        /// </summary>
        private void BotBuy()
        {
            var mgr = Breachline.Game.MatchManager2v2.Instance;
            var w = Weapon;
            if (mgr == null || w == null || !mgr.BuyPhaseActive) return;
            if (_botBoughtRound == mgr.CurrentRound.Value) return;
            if (Random.value > 0.6f * Time.deltaTime * 10f) return; // petite hésitation, pas tous à la même image
            _botBoughtRound = mgr.CurrentRound.Value;
            if (Random.value < Profile.SmartBuy)
            {
                foreach (int item in BotLevels.SmartKit(w.Credits.Value, w.PrimaryIndex.Value >= 0, w.SecondaryIndex.Value >= 0, w.HasArmor)) w.RequestBuy(item);
                return;
            }
            if (w.PrimaryIndex.Value < 0) BotBuyWeapon(w);
            // Avec l'or restant : utilitaires, puis un meilleur pistolet
            int[] order = { 0, 1, 2 };
            for (int i = 0; i < order.Length; i++) { int j = Random.Range(i, order.Length); (order[i], order[j]) = (order[j], order[i]); }
            foreach (int k in order)
            {
                int price = Breachline.Combat.UtilityCatalog.Prices[k];
                if (w.Credits.Value >= price + 400 && Random.value < 0.7f) w.RequestBuy(Breachline.Combat.UtilityCatalog.ShopBase + k);
            }
            // Équipement : armure, puis un accessoire adapté à l'arme
            if (!w.HasArmor && w.Credits.Value >= 650 && Random.value < 0.75f) w.RequestBuy(Breachline.Combat.GearCatalog.ShopBase + (int)Breachline.Combat.Gear.Armor);
            var carrier = w.CarrierBase;
            if (carrier.Category == Breachline.Combat.WeaponCategory.Precision && w.Credits.Value >= 750 && Random.value < 0.6f)
                w.RequestBuy(Breachline.Combat.GearCatalog.ShopBase + (int)Breachline.Combat.Gear.Scope4);
            else if (carrier.Category == Breachline.Combat.WeaponCategory.Fusil && w.Credits.Value >= 550 && Random.value < 0.5f)
                w.RequestBuy(Breachline.Combat.GearCatalog.ShopBase + (int)(Random.value < 0.5f ? Breachline.Combat.Gear.Grip : Breachline.Combat.Gear.Scope2));
            if (w.Credits.Value >= 500 && Random.value < 0.3f) w.RequestBuy(Breachline.Combat.GearCatalog.ShopBase + (int)Breachline.Combat.Gear.FastMag);
            if (w.SecondaryIndex.Value < 0 && w.Credits.Value >= 1400 && Random.value < 0.5f)
                w.RequestBuy(Breachline.Combat.WeaponCatalog.IndexOf(Breachline.Combat.WeaponType.ViperDuals));
        }

        private void BotBuyWeapon(Breachline.Combat.NetworkWeapon2D w)
        {

            int credits = w.Credits.Value;
            var choices = new System.Collections.Generic.List<int>();
            var cats = credits >= 2900
                ? new[] { Breachline.Combat.WeaponCategory.Fusil, Breachline.Combat.WeaponCategory.Precision, Breachline.Combat.WeaponCategory.Lourde }
                : credits >= 1500
                    ? new[] { Breachline.Combat.WeaponCategory.Pm, Breachline.Combat.WeaponCategory.Pompe }
                    : credits >= 500 && Random.value < 0.5f
                        ? new[] { Breachline.Combat.WeaponCategory.Pistolet }
                        : new Breachline.Combat.WeaponCategory[0];
            var all = Breachline.Combat.WeaponCatalog.All;
            for (int i = 0; i < all.Count; i++)
            {
                if (!Breachline.Combat.WeaponCatalog.InShop(i) || all[i].Price > credits) continue;
                if (System.Array.IndexOf(cats, all[i].Category) < 0) continue;
                // Le gros fusil de précision reste rare
                if (all[i].Type == Breachline.Combat.WeaponType.Sniper && Random.value > 0.25f) continue;
                choices.Add(i);
            }
            if (choices.Count == 0) return;
            w.RequestBuy(choices[Random.Range(0, choices.Count)]);
        }

        // ---- Level of the bot: see BotLevels ----
        private BotProfile Profile => BotLevels.Get(BotLevels.ForTeam(TeamId.Value, VextBridge.Config.BotLevel));
        private NetworkPlayerController2D _botTarget;
        private Vector2 _botTargetPos, _botTargetVelocity;
        private float _botTargetSeenAt = -99f, _botFightStart, _botReactAt, _botAimOffset, _botNextAimOffset;
        private int _botLastHealth;
        private Vector2 _botCover;
        private float _botCoverUntil, _botNextCoverSearch;
        private bool _botCoverWanted, _botInNeed;

        /// <summary>
        /// Part of the delay that the server does not compensate for shots (see LagCompensation): a remote bot must aim
        /// further ahead by that much, like a player does.
        /// </summary>
        private float BotNetDelay
        {
            get
            {
                if (IsServer || NetworkManager == null) return 0f;
                ulong rtt = NetworkManager.NetworkConfig.NetworkTransport.GetCurrentRtt(NetworkManager.ServerClientId);
                return Mathf.Min(0.4f, Breachline.Combat.LagCompensation.ViewDelay(rtt)) - Breachline.Combat.LagCompensation.RewindFor(rtt);
            }
        }

        /// <summary>Follows the enemy in sight: how it moves, and when the bot has had time to react to it.</summary>
        private void BotTrack(NetworkPlayerController2D target, in BotProfile profile)
        {
            Vector2 now = target.transform.position;
            if (target != _botTarget || Time.time - _botTargetSeenAt > 0.25f)
            {
                bool expected = target == _botTarget && Time.time - _botTargetSeenAt < profile.Memory;
                _botReactAt = Time.time + Random.Range(profile.ReactionMin, profile.ReactionMax) * (expected ? 0.6f : 1f);
                _botTarget = target;
                _botTargetVelocity = Vector2.zero;
                _botFightStart = Time.time;
                _botNextAimOffset = 0f;
            }
            else if (Time.deltaTime > 0f)
            {
                Vector2 speed = Vector2.ClampMagnitude((now - _botTargetPos) / Time.deltaTime, 8f);
                _botTargetVelocity = Vector2.Lerp(_botTargetVelocity, speed, 1f - Mathf.Exp(-Time.deltaTime / 0.12f));
            }
            _botTargetPos = now;
            _botTargetSeenAt = Time.time;
            if (Time.time >= _botNextAimOffset)
            {
                _botNextAimOffset = Time.time + Random.Range(0.35f, 0.6f);
                float settled = Mathf.Clamp01((Time.time - _botFightStart) / 1.2f);
                // Sum of two draws: small errors are more frequent than large ones
                _botAimOffset = (Random.value + Random.value - 1f) * 1.6f * profile.AimError * Mathf.Lerp(1f, profile.SettledError, settled);
            }
        }

        /// <summary>Nearest reachable point hidden from the enemy; false when there is none.</summary>
        private bool BotFindCover(Vector2 pos, Vector2 enemy, out Vector2 cover)
        {
            cover = pos;
            int mask = ObstacleMaskValue;
            for (float distance = 0.8f; distance < 2.5f; distance += 0.8f)
            {
                for (int i = 0; i < 12; i++)
                {
                    Vector2 dir = Quaternion.Euler(0f, 0f, i * 30f) * Vector2.up;
                    Vector2 point = pos + dir * distance;
                    if (Physics2D.CircleCast(pos, 0.42f, dir, distance, mask).collider != null) continue;
                    if (Physics2D.Linecast(enemy, point, mask).collider == null) continue;
                    cover = point;
                    return true;
                }
            }
            return false;
        }

        private static readonly Collider2D[] BotBullets = new Collider2D[24];
        private float _botNextBulletLook, _botDodgeUntil;

        /// <summary>Looks for bullets in flight like a player does: ten times a second, and not at point-blank range.</summary>
        private void BotWatchBullets(Vector2 pos, in BotProfile profile)
        {
            if (profile.BulletDodge <= 0f || Time.time < _botNextBulletLook) return;
            _botNextBulletLook = Time.time + 0.1f;
            var bullets = new ContactFilter2D { useTriggers = true };
            bullets.SetLayerMask(1 << Breachline.Combat.NetworkProjectile2D.ProjectileLayer);
            int count = Physics2D.OverlapCircle(pos, 6f, bullets, BotBullets);
            for (int i = 0; i < count; i++)
            {
                var body = BotBullets[i].attachedRigidbody;
                if (body == null || (body.position - pos).sqrMagnitude < 2f * 2f) continue;
                Vector2 side = BotLevels.DodgeSide(pos, body.position, body.linearVelocity);
                if (side == Vector2.zero || !CanSee(body.position)) continue;
                if (Random.value < profile.BulletDodge) { _botStrafeDir = side; _botDodgeUntil = _botStrafeUntil = Time.time + 0.22f; }
                return;
            }
        }

        /// <summary>Movement in a fight. The shot itself is decided by the caller.</summary>
        private Vector2 BotFightMove(Vector2 pos, Vector2 enemy, in BotProfile profile)
        {
            var w = Weapon;
            Vector2 to = enemy - pos;
            float dist = to.magnitude;
            float range = w != null ? w.CurrentWeapon.Range : 10f;

            // Reloading: hide first. Not when hurt: leaving a fight halfway loses it.
            bool inNeed = w != null && (w.IsReloading || w.Ammo.Value == 0);
            if (inNeed && !_botInNeed) _botCoverWanted = Random.value < profile.Cover;
            _botInNeed = inNeed;
            if (inNeed && _botCoverWanted && dist > 6f)
            {
                if (Time.time >= _botNextCoverSearch)
                {
                    _botNextCoverSearch = Time.time + 0.25f;
                    if (BotFindCover(pos, enemy, out _botCover)) _botCoverUntil = Time.time + 0.6f;
                }
                if (Time.time < _botCoverUntil) return (_botCover - pos).magnitude > 0.15f ? BotSteer(_botCover - pos) : Vector2.zero;
            }

            if (dist > range * Mathf.Min(1f, profile.RangeUse) * 0.95f || dist > 11f && profile.RangeUse > 1f)
            {
                _walking = dist < range + 2f;
                return BotGoTo(enemy);
            }
            if (dist < 2f) return BotSteer(-to);

            BotWatchBullets(pos, profile);
            if (Time.time < _botDodgeUntil) return BotSteer(_botStrafeDir);

            // Side steps while shooting: slightly less accurate, but much harder to hit
            if (Time.time >= _botStrafeUntil && Random.value < profile.StrafesPerSecond * Time.deltaTime)
            {
                _botStrafeDir = new Vector2(-to.y, to.x).normalized * (Random.value < 0.5f ? -1f : 1f);
                _botStrafeUntil = Time.time + Random.Range(0.4f, 0.9f);
            }
            if (Time.time >= _botStrafeUntil) return Vector2.zero;
            _walking = true;
            return BotSteer(_botStrafeDir);
        }

        /// <summary>Hit: sometimes dodge sideways, if there is room.</summary>
        private void BotDodge(Vector2 to, in BotProfile profile)
        {
            bool hit = Health.Value < _botLastHealth;
            _botLastHealth = Health.Value;
            if (!hit || Frozen || _dashCooldownTimer > 0f || _dashesLeft <= 0 || Random.value >= profile.DashWhenHit) return;
            Vector2 side = new Vector2(-to.y, to.x).normalized * (Random.value < 0.5f ? -1f : 1f);
            for (int i = 0; i < 2; i++, side = -side)
            {
                if (Physics2D.CircleCast(transform.position, 0.42f, side, dashSpeed * dashDuration, ObstacleMaskValue).collider != null) continue;
                StartDash(side);
                return;
            }
        }

        /// <summary>Vrai quand le bot veut tirer (lu par NetworkWeapon2D).</summary>
        public bool BotWantsFire { get; private set; }

        /// <summary>Auto-test : impose le site visé par le pilote automatique pour la manche en cours.</summary>
        internal void TestForceSite(Breachline.Game.ControlZone zone)
        {
            BotPickObjective();
            _botSite = zone;
            _botExecuteAt = 0f;
        }

        private void BotPickObjective()
        {
            var mgr = Breachline.Game.MatchManager2v2.Instance;
            int round = mgr != null ? mgr.CurrentRound.Value : 0;
            if (round == _botObjectiveRound) return;
            _botObjectiveRound = round;
            var zones = new System.Collections.Generic.List<Breachline.Game.ControlZone>(Breachline.Game.ControlZone.All);
            zones.Sort((a, b) => string.CompareOrdinal(a.Label, b.Label));
            bool attacker = mgr == null || mgr.IsAttacker(TeamId.Value);
            if (zones.Count == 0) _botSite = null;
            else if (attacker)
            {
                // Attaque groupée : toute l'équipe vise le même site (varie selon la manche)
                int pick = Mathf.Abs(round * 7919 + 13) % 977 % zones.Count;
                _botSite = zones[pick];
            }
            else
            {
                // Défense répartie sur les deux sites
                int rank = 0;
                foreach (var other in AllPlayers)
                    if (other != null && other.TeamId.Value == TeamId.Value && other.NetworkObjectId < NetworkObjectId) rank++;
                _botSite = zones[BotLevels.DefendedSite(rank, round, zones.Count)];
            }
            _botSiteOffset = Random.insideUnitCircle * 0.5f;
            _botStagingOffset = new Vector2(Random.Range(-2.5f, 2.5f), Random.Range(-4.5f, 4.5f)); // on s'étale en équipe
            _botDefendOffset = BotLevels.DefenderPost(TeamId.Value, Random.insideUnitCircle * 2.2f);
            _botPostPlantOffset = Random.insideUnitCircle.normalized * Random.Range(3f, 5f);
            _botExecuteAt = -1f;
        }

        private Breachline.Game.ControlZone _botSite;
        private Vector2 _botSiteOffset, _botStagingOffset, _botDefendOffset, _botPostPlantOffset;
        private bool _botInteract;
        private float _botNextPing;
        private static readonly float[] TeamNextPing = new float[2];
        private float _botExecuteAt = -1f;
        private bool _botSneak;

        /// <summary>
        /// Objectif du moment : sites fermés = position d'attente de son côté (reconnaissance) ;
        /// sites ouverts = défendre un site que l'adversaire prend, sinon prendre le sien.
        /// </summary>
        private void BotUpdateObjective(Vector2 pos)
        {
            var mgr = Breachline.Game.MatchManager2v2.Instance;
            _botInteract = false;
            _botSneak = false;
            if (_botSite == null) { _botObjective = Vector2.zero; _botObjectiveName = "centre"; return; }
            bool attacker = mgr == null || mgr.IsAttacker(TeamId.Value);
            float home = TeamId.Value == 0 ? -1f : 1f;
            Vector2 site = _botSite.transform.position;

            // Charge posée : les attaquants la gardent, les défenseurs vont la désamorcer
            if (mgr != null && mgr.Bomb.Value == Breachline.Game.MatchManager2v2.BombPhase.Planted)
            {
                Vector2 bomb = mgr.BombPos.Value;
                if (attacker)
                {
                    _botObjective = bomb + _botPostPlantOffset;
                    _botObjectiveName = "garde la charge";
                }
                else
                {
                    _botObjective = bomb;
                    _botObjectiveName = "désamorçage";
                    _botSneak = true;
                    if ((pos - bomb).magnitude < Breachline.Game.MatchManager2v2.DefuseRadius * 0.8f) _botInteract = true;
                }
                return;
            }

            if (!attacker)
            {
                // Alone against everyone: wait between the sites, close enough to reach either one
                if (Profile.Careful && BotIsLastOfTeam())
                {
                    _botObjective = new Vector2(site.x, 0f) + _botDefendOffset;
                    _botObjectiveName = "entre les sites";
                    return;
                }
                // Défense : on s'installe sur son site dès le départ
                _botObjective = site + _botDefendOffset;
                _botObjectiveName = $"défense {_botSite.Label}";
                _botSneak = (pos - site).magnitude < 8f;
                return;
            }

            // Attaque : attente de son côté tant que la pose est impossible, puis exécution groupée et pose
            Vector2 staging = new Vector2(home * 13f * Breachline.Game.ArenaLayout.ScaleX, site.y * 0.55f) + _botStagingOffset;
            if (mgr != null && !mgr.SitesOpen)
            {
                _botExecuteAt = -1f;
                _botObjective = staging;
                _botObjectiveName = $"attente {_botSite.Label}";
                return;
            }
            if (_botExecuteAt < 0f) _botExecuteAt = Time.time + 1f + Random.Range(0f, Profile.ExecuteSpread);
            if (Time.time < _botExecuteAt)
            {
                _botObjective = staging;
                _botObjectiveName = $"timing {_botSite.Label}";
                return;
            }
            _botSneak = (pos - site).magnitude < 7f; // on court jusqu'aux abords du site, puis on marche
            _botObjective = site + _botSiteOffset * _botSite.Radius * 0.5f;
            _botObjectiveName = $"pose {_botSite.Label}";
            // Well inside: on the very edge, the server can see it just outside, and the charge was never planted
            if ((pos - site).magnitude < _botSite.Radius * 0.8f) _botInteract = true;
        }

        private bool BotIsLastOfTeam()
        {
            foreach (var other in AllPlayers)
                if (other != null && other != this && other.IsAlive.Value && other.TeamId.Value == TeamId.Value) return false;
            return true;
        }

        /// <summary>No time left to look for enemies: a charge to defuse, or the end of the round without a plant.</summary>
        private bool BotMustHurry()
        {
            var mgr = Breachline.Game.MatchManager2v2.Instance;
            if (mgr == null) return false;
            bool planted = mgr.Bomb.Value == Breachline.Game.MatchManager2v2.BombPhase.Planted;
            return mgr.IsAttacker(TeamId.Value) ? !planted && mgr.SitesOpen && mgr.RoundSecondsLeft.Value < 25 : planted;
        }

        /// <summary>Shortest way to a point, around the walls. Without a known way, straight ahead and along the walls.</summary>
        private Vector2 BotGoTo(Vector2 point)
        {
            Vector2 pos = transform.position;
            var mgr = Breachline.Game.MatchManager2v2.Instance;
            return BotNav.TryDirection(pos, point, ObstacleMaskValue, mgr != null ? mgr.CurrentRound.Value : 0, out Vector2 way)
                ? way.normalized
                : BotSteer(point - pos);
        }

        /// <summary>Direction vers la cible en contournant les obstacles proches (essais à ±30°, ±60°…).</summary>
        private Vector2 BotSteer(Vector2 desired)
        {
            if (desired.sqrMagnitude < 0.0001f || visionCone == null) return desired;
            desired.Normalize();
            Vector2 pos = transform.position;
            int mask = visionCone.ObstacleMask;
            if (!Physics2D.CircleCast(pos, 0.42f, desired, 1.4f, mask)) return desired;
            foreach (float a in new[] { 30f, 60f, 90f, 120f, 150f })
            {
                foreach (float s in new[] { _botAvoidSign, -_botAvoidSign })
                {
                    Vector2 d = Quaternion.Euler(0f, 0f, a * s) * desired;
                    if (!Physics2D.CircleCast(pos, 0.42f, d, 1.4f, mask))
                    {
                        _botAvoidSign = s;
                        return d;
                    }
                }
            }
            return -desired;
        }

        private void BotUpdate()
        {
            if (_dashCooldownTimer > 0f) _dashCooldownTimer -= Time.deltaTime;
            BotPickObjective();
            Vector2 pos = transform.position;
            BotUpdateObjective(pos);
            BotProfile profile = Profile;
            Vector2 threatSide = new Vector2(TeamId.Value == 0 ? 1f : -1f, 0f);
            bool remembers = _botTarget != null && _botTarget.IsAlive.Value && Time.time - _botTargetSeenAt < profile.Memory;
            bool hurry = profile.Careful && BotMustHurry();

            // Ennemi visible le plus proche
            NetworkPlayerController2D target = null;
            float best = float.MaxValue;
            foreach (var other in AllPlayers)
            {
                if (other == null || other == this || !other.IsAlive.Value || other.TeamId.Value == TeamId.Value) continue;
                float d = ((Vector2)other.transform.position - pos).sqrMagnitude;
                if (CanSee(other.transform.position) && d < best) { best = d; target = other; }
            }

            Vector2 aim;
            Vector2 move = Vector2.zero;
            _walking = false;
            BotWantsFire = false;
            _botHug = false;
            int roundNow = Breachline.Game.MatchManager2v2.Instance != null ? Breachline.Game.MatchManager2v2.Instance.CurrentRound.Value : 0;
            var bw = Weapon;

            // Après une flash lancée : on détourne le regard
            if (Time.time < _botLookAwayUntil)
            {
                transform.rotation = Quaternion.Euler(0f, 0f, Mathf.Atan2(_botLookAway.y, _botLookAway.x) * Mathf.Rad2Deg - 90f);
                _moveInput = Vector2.zero;
                return;
            }

            // Ennemi repéré par l'équipe (mur tenu, capteur) : position connue
            NetworkPlayerController2D spotted = null;
            if (target == null)
            {
                float support = profile.SupportRange * Breachline.Game.ArenaLayout.ScaleX / BotLevels.SupportMapScale;
                float bestSpot = support * support;
                foreach (var other in AllPlayers)
                {
                    if (other == null || !other.IsAlive.Value || other.TeamId.Value == TeamId.Value || !other.IsSpotted) continue;
                    float d = ((Vector2)other.transform.position - pos).sqrMagnitude;
                    if (d < bestSpot) { bestSpot = d; spotted = other; }
                }
            }

            if (Frozen)
            {
                // Phase d'achat : on achète, on regarde vers l'objectif, et on attend à la sortie du camp
                aim = _botObjective - pos;
                var camp = InBuyPhase ? Breachline.Game.MatchManager2v2.CampBounds(TeamId.Value) : null;
                if (camp != null)
                {
                    Vector2 exit = BotLevels.CampExit(camp.Value, _botObjective);
                    if ((exit - pos).magnitude > 0.8f) move = BotGoTo(exit);
                }
                if (IsAi.Value || VextBridge.Config.IsBot) BotBuy();
            }
            else if (target != null)
            {
                // Ennemi vu : on le signale à l'équipe (limité pour ne pas inonder)
                int tIdx = Mathf.Clamp(TeamId.Value, 0, 1);
                if (IsServer && Time.time >= _botNextPing && Time.time >= TeamNextPing[tIdx])
                {
                    _botNextPing = Time.time + 8f;
                    TeamNextPing[tIdx] = Time.time + 2.5f;
                    PingServer(0, target.transform.position);
                }
                Vector2 to = (Vector2)target.transform.position - pos;
                float dist = to.magnitude;
                BotTrack(target, profile);
                BotDodge(to, profile);
                move = BotFightMove(pos, target.transform.position, profile);
                // Tient son angle collé au mur s'il y était (combat depuis la couverture)
                _botHug = _hugging && dist > 4f && move == Vector2.zero;
                aim = transform.up;
                if (Time.time >= _botReactAt && bw != null)
                {
                    Breachline.Combat.WeaponStats gun = bw.CurrentWeapon;
                    Vector2 lead = BotLevels.LeadPoint(pos, target.transform.position, _botTargetVelocity, gun.ProjectileSpeed, BotNetDelay, profile.Lead) - pos;
                    aim = Quaternion.Euler(0f, 0f, _botAimOffset) * lead;
                    BotWantsFire = lead.magnitude <= gun.Range * profile.RangeUse
                                          && Vector2.Angle(transform.up, aim) < Mathf.Max(profile.FireCone, BotLevels.BodyAngle(dist));
                }
                // Flash sur un ennemi à moyenne distance, puis on détourne le regard (les bons gardent la leur : voir plus bas)
                if (!profile.Careful && bw != null && bw.HasUtility(Breachline.Combat.UtilityKind.Flash) && _botFlashRound != roundNow
                    && dist > 5f && dist < 11f && Random.value < 0.8f * Time.deltaTime)
                {
                    _botFlashRound = roundNow;
                    bw.RequestThrow(Breachline.Combat.UtilityKind.Flash, (Vector2)target.transform.position);
                    _botLookAway = -to.normalized;
                    _botLookAwayUntil = Time.time + 1.0f;
                }
            }
            else if (remembers && !_botInteract && !hurry)
            {
                // Lost sight of an enemy: keep the angle, reload behind cover if needed, then go and look
                aim = _botTargetPos + _botTargetVelocity * 0.3f - pos;
                BotDodge(aim, profile);
                float lost = Time.time - _botTargetSeenAt;
                var game = Breachline.Game.MatchManager2v2.Instance;
                bool holds = profile.Careful && game != null && !game.IsAttacker(TeamId.Value)
                             && game.Bomb.Value != Breachline.Game.MatchManager2v2.BombPhase.Planted;
                // Good players flash an enemy behind a corner, not one who is already shooting at them
                if (profile.Careful && bw != null && bw.HasUtility(Breachline.Combat.UtilityKind.Flash) && _botFlashRound != roundNow
                    && lost > 0.3f && aim.magnitude > 4f && aim.magnitude < 9f && Random.value < 2f * Time.deltaTime)
                {
                    _botFlashRound = roundNow;
                    bw.RequestThrow(Breachline.Combat.UtilityKind.Flash, _botTargetPos);
                    _botLookAway = -aim.normalized;
                    _botLookAwayUntil = Time.time + Breachline.Combat.UtilityCatalog.FlightSeconds + 0.1f;
                }
                if (_botInNeed && _botCoverWanted && Time.time < _botCoverUntil + 1.5f) move = Vector2.zero;
                else if (!holds && lost > 1f && aim.magnitude > 2f) { move = BotGoTo(_botTargetPos); _walking = true; }
                _botInNeed = bw != null && bw.IsReloading;
            }
            else if (spotted != null && !_botInteract && !hurry)
            {
                // Repéré par un coéquipier : on se tourne vers lui et on approche en silence
                aim = (Vector2)spotted.transform.position - pos;
                if (aim.magnitude > 6f) { move = BotGoTo(spotted.transform.position); _walking = true; }
            }
            else if (!_botInteract && !hurry && NoiseSystem.TryGetRecentEnemyNoise(TeamId.Value, pos, 3f, out Vector2 heard))
            {
                // Bruit ennemi : on se tourne et on avance prudemment (en marchant)
                aim = heard - pos;
                if (aim.magnitude > 2.5f) { move = BotGoTo(heard); _walking = true; }
            }
            else
            {
                Vector2 toObj = _botObjective - pos;
                float dist = toObj.magnitude;
                // Exécution d'un site : fumigène entre le site et le côté adverse
                if (_botSneak && _botSite != null && bw != null && bw.HasUtility(Breachline.Combat.UtilityKind.Smoke) && _botSmokeRound != roundNow && dist < 9f)
                {
                    _botSmokeRound = roundNow;
                    float enemySide = TeamId.Value == 0 ? 1f : -1f;
                    bw.RequestThrow(Breachline.Combat.UtilityKind.Smoke, (Vector2)_botSite.transform.position + new Vector2(enemySide * 3.5f, 0f));
                }
                if (_botInteract)
                {
                    // Pose / désamorçage : immobile, on surveille les alentours
                    aim = profile.ScanAngle >= 360f
                        ? Quaternion.Euler(0f, 0f, Time.time * 40f) * Vector2.up
                        : Quaternion.Euler(0f, 0f, Mathf.Sin(Time.time * 1.5f) * profile.ScanAngle * 0.5f) * threatSide;
                }
                else if (dist > 1.2f)
                {
                    move = BotGoTo(_botObjective);
                    // Course seulement pour se replacer de son côté ; approche des sites en silence
                    _walking = !hurry && (dist < 8f || _botSneak);
                    aim = move;
                    if (hurry && remembers) aim = _botTargetPos - pos;
                }
                else
                {
                    // Tient la position : collé au mur s'il y en a un, balaye du regard (en attente : surtout vers le centre)
                    _botHug = true;
                    // Capteur posé devant soi pour couvrir l'angle tenu
                    // Capteur : jeté vers le côté adverse, sur le passage probable des ennemis
                    // Attaque : sur le site visé (révèle les défenseurs) ; défense : sur l'accès adverse à son site
                    var mmS = Breachline.Game.MatchManager2v2.Instance;
                    if (bw != null && _botSite != null && mmS != null && mmS.PrepSecondsLeft.Value == 0 && bw.HasUtility(Breachline.Combat.UtilityKind.Sensor) && _botSensorRound != roundNow)
                    {
                        float enemySideS = TeamId.Value == 0 ? 1f : -1f;
                        Vector2 siteS = _botSite.transform.position;
                        bool atkS = mmS.IsAttacker(TeamId.Value);
                        Vector2 toward = atkS ? siteS : siteS + new Vector2(enemySideS * 5f, 0f);
                        float dS = (toward - pos).magnitude;
                        if (dS < 11f && dS > 3f && Random.value < 1.2f * Time.deltaTime)
                        {
                            _botSensorRound = roundNow;
                            bw.RequestThrow(Breachline.Combat.UtilityKind.Sensor, toward);
                        }
                    }
                    if (Time.time >= _botNextScan)
                    {
                        _botNextScan = Time.time + Random.Range(1.2f, 2.5f);
                        var mm = Breachline.Game.MatchManager2v2.Instance;
                        if (mm != null && !mm.SitesOpen)
                        {
                            Vector2 toMid = -pos;
                            _botScanAngle = Mathf.Atan2(toMid.y, toMid.x) * Mathf.Rad2Deg - 90f + Random.Range(-50f, 50f);
                        }
                        else _botScanAngle = Mathf.Atan2(threatSide.y, threatSide.x) * Mathf.Rad2Deg - 90f + Random.Range(-0.5f, 0.5f) * profile.ScanAngle;
                    }
                    aim = Quaternion.Euler(0f, 0f, _botScanAngle) * Vector2.up;
                }
            }
            _moveInput = move.sqrMagnitude > 0.0001f ? move.normalized : Vector2.zero;
            SetInteract(_botInteract && target == null && !Frozen);

            // Bloqué contre un mur : on change de côté de contournement
            if (_rb != null && _moveInput.sqrMagnitude > 0.01f && _rb.linearVelocity.sqrMagnitude < 0.2f)
            {
                _botStuckTimer += Time.deltaTime;
                if (_botStuckTimer > 0.5f) { _botStuckTimer = 0f; _botAvoidSign = -_botAvoidSign; }
            }
            else _botStuckTimer = 0f;

            if (aim.sqrMagnitude > 0.001f)
            {
                float angle = Mathf.Atan2(aim.y, aim.x) * Mathf.Rad2Deg - 90f;
                transform.rotation = Quaternion.RotateTowards(transform.rotation, Quaternion.Euler(0f, 0f, angle), profile.TurnSpeed * Time.deltaTime);
            }

            if (Time.time >= _botNextLog)
            {
                _botNextLog = Time.time + 10f;
                Debug.Log($"[Bot] pos={pos} vit={(_rb != null ? _rb.linearVelocity.magnitude : 0f):0.0} objectif={_botObjectiveName} cible={(target != null ? target.PlayerName.Value.ToString() : "-")} pv={Health.Value}");
            }
        }

        private void Update()
        {
            if (!IsOwner || !IsAlive.Value)
            {
                BotWantsFire = false;
                return;
            }
            if (UsesBotBrain)
            {
                BotUpdate();
                return;
            }

            var kb = Keyboard.current;
            var mouse = Mouse.current;
            if (kb == null) return;
            // Physique interpolée pour son propre personnage : mouvement fluide et immédiat à l'écran
            if (_rb != null && _rb.interpolation != RigidbodyInterpolation2D.Interpolate) _rb.interpolation = RigidbodyInterpolation2D.Interpolate;
            // Menu pause / paramètres / boutique ouverts : le personnage ne bouge plus et ne vise plus
            if (Breachline.UI.SettingsMenu.IsOpen || Breachline.UI.BreachlineHudAndDraftUI.ShopVisible)
            {
                _moveInput = Vector2.zero; _leanInput = 0; _walking = false; SetInteract(false);
                return;
            }

            float x = (Breachline.UI.Binds.Held(Breachline.UI.BindAction.Right) ? 1f : 0f) - (Breachline.UI.Binds.Held(Breachline.UI.BindAction.Left) ? 1f : 0f);
            float y = (Breachline.UI.Binds.Held(Breachline.UI.BindAction.Up) ? 1f : 0f) - (Breachline.UI.Binds.Held(Breachline.UI.BindAction.Down) ? 1f : 0f);
            _moveInput = new Vector2(x, y).normalized;
            _walking = Breachline.UI.Binds.Held(Breachline.UI.BindAction.Walk);
            // Se coller au mur : un appui colle (et on y reste), un autre appui décolle — comme dans Rainbow
            if (Breachline.UI.Binds.Down(Breachline.UI.BindAction.Hug)) { _hugToggle = !_hugToggle; _hugToggleTime = Time.time; }
            _hugRequested = _hugToggle;
            // Décalage gauche / droite (maintenu) : on sort la tête rapidement, on revient en relâchant
            _leanInput = (Breachline.UI.Binds.Held(Breachline.UI.BindAction.LeanRight) ? 1 : 0) - (Breachline.UI.Binds.Held(Breachline.UI.BindAction.LeanLeft) ? 1 : 0);
            // G maintenu : poser / désamorcer la charge (immobile)
            bool wantAct = Breachline.UI.Binds.Held(Breachline.UI.BindAction.Interact) && !Frozen;
            SetInteract(wantAct);
            if (wantAct && ActionKind.Value != 0) _moveInput = Vector2.zero;

            if (_dashCooldownTimer > 0f) _dashCooldownTimer -= Time.deltaTime;

            if (!Frozen && Breachline.UI.Binds.Down(Breachline.UI.BindAction.Dash) && _dashCooldownTimer <= 0f && _dashesLeft > 0 && _moveInput.sqrMagnitude > 0.01f)
            {
                _hugToggle = false;
                StartDash(_moveInput);
            }

            if (mouse != null && _mainCam != null)
            {
                Vector3 mouseWorld = _mainCam.ScreenToWorldPoint(mouse.position.ReadValue());
                Vector2 aimDir = (Vector2)mouseWorld - (Vector2)transform.position;
                if (aimDir.sqrMagnitude > 0.001f)
                {
                    float angle = Mathf.Atan2(aimDir.y, aimDir.x) * Mathf.Rad2Deg - 90f;
                    transform.rotation = Quaternion.Euler(0f, 0f, angle);
                }
            }
        }

        /// <summary>Phase d'achat : on peut se déplacer, mais seulement dans la zone de son camp.</summary>
        private static bool InBuyPhase => Breachline.Game.MatchManager2v2.Instance != null
                                          && Breachline.Game.MatchManager2v2.Instance.PrepSecondsLeft.Value > 0
                                          && !Breachline.Game.MatchManager2v2.Instance.RoundEnding.Value;

        // Réactivité : vitesse atteinte en ~0,1 s, arrêt quasi immédiat
        private const float RunAccel = 34f, WalkAccel = 40f, StopDecel = 48f;

        private void FixedUpdate()
        {
            if (IsSpawned && IsServer) CheckOwnerMovement();
            bool buyPhase = InBuyPhase;
            if (!IsOwner || !IsAlive.Value || (Frozen && !buyPhase))
            {
                if (IsOwner) { _rb.linearVelocity = Vector2.zero; _dashTimer = 0f; }
                return;
            }
            MoveStep();
            if (buyPhase) ClampToCamp();
        }

        /// <summary>Reste dans le rectangle de son camp pendant la phase d'achat.</summary>
        private void ClampToCamp()
        {
            var cb = Breachline.Game.MatchManager2v2.CampBounds(TeamId.Value);
            if (cb == null) return;
            var b = cb.Value;
            float m = 0.45f;
            Vector2 p = _rb.position, v = _rb.linearVelocity;
            Vector2 next = p + v * Time.fixedDeltaTime;
            if (next.x < b.min.x + m && v.x < 0f || next.x > b.max.x - m && v.x > 0f) v.x = 0f;
            if (next.y < b.min.y + m && v.y < 0f || next.y > b.max.y - m && v.y > 0f) v.y = 0f;
            _rb.linearVelocity = v;
            var c = new Vector2(Mathf.Clamp(p.x, b.min.x + m, b.max.x - m), Mathf.Clamp(p.y, b.min.y + m, b.max.y - m));
            if ((c - p).sqrMagnitude > 0.0001f) _rb.position = c;
        }

        private void MoveStep()
        {

            if (_dashTimer > 0f)
            {
                // Counted in physics steps: counted per frame, a slow frame made the dash up to twice as long
                _dashTimer -= Time.fixedDeltaTime;
                if (_dashTimer < 0.001f) _dashTimer = 0f; // rounding must not add a step
                _rb.linearVelocity = _dashDir * dashSpeed;
                return;
            }

            int lean = UsesBotBrain ? 0 : _leanInput;
            if ((lean != 0 || _leanActive) && LeanMove(lean)) return;

            bool wantHug = UsesBotBrain ? _botHug : _hugRequested;
            if (wantHug && (_hugging || TryStartHug())) { HugMove(); if (!_hugging && !UsesBotBrain) _hugToggle = false; return; }
            if (wantHug && !UsesBotBrain) { _hugToggle = false; _hugFailTime = Time.time; }
            _hugging = false;

            // Réponse immédiate aux touches (légère montée en vitesse pour rester lisible)
            Vector2 target = _moveInput * (_walking ? WalkSpeed : RunSpeed);
            float accel = target.sqrMagnitude < 0.01f ? StopDecel : _walking ? WalkAccel : RunAccel;
            Vector2 v = Vector2.MoveTowards(_rb.linearVelocity, target, accel * Time.fixedDeltaTime);
            // Jamais plus vite que la course (sortie de dash, poussées entre joueurs)
            float cap = _walking ? Mathf.Max(WalkSpeed, Mathf.Min(RunSpeed, v.magnitude - StopDecel * Time.fixedDeltaTime)) : RunSpeed;
            if (v.magnitude > cap) v = v.normalized * cap;
            _rb.linearVelocity = v;
        }

        // ---- Coller au mur (Ctrl / C) ----
        // On se plaque contre le mur le plus proche, on glisse le long (en silence, visée stable),
        // et au bout du mur on « décale » juste assez pour voir l'angle, puis on revient à couvert.
        private bool _hugRequested;
        private bool _hugToggle;
        private float _hugToggleTime = -10f;
        /// <summary>Appui sur « coller au mur » sans mur à portée (info HUD).</summary>
        public bool HugFailedRecently => !_hugging && Time.time - _hugFailTime < 1.5f;
        private float _hugFailTime = -10f;
        private float _wallDist;
        private const float HugReach = 1.7f;
        private bool _botHug;
        private bool _hugging;
        private Vector2 _wallNormal;
        private bool _hasEdge;
        private Vector2 _edgeAnchor;
        private Vector2 _edgeDir;

        public bool IsHugging => _hugging;
        /// <summary>Décalé au bout d'un mur (partiellement à découvert).</summary>
        public bool IsPeeking => (_leanActive && _leanOffset > 0.12f) || (_hugging && _hasEdge && Vector2.Dot((Vector2)transform.position - _edgeAnchor, _edgeDir) > 0.12f);
        public bool IsLeaning => _leanActive;

        // ---- Décalage (Q / E maintenus) : glissement latéral rapide et limité, retour automatique ----
        private int _leanInput, _leanSide;
        private bool _leanActive;
        private Vector2 _leanAnchor, _leanAxis;
        private float _leanOffset;
        private const float LeanDistance = 0.8f, LeanSpeed = 10f;

        private bool LeanMove(int lean)
        {
            Vector2 pos = _rb.position;
            if (lean != 0 && !_leanActive)
            {
                _leanActive = true;
                _leanAnchor = pos;
                Vector2 right = transform.right; // transform.up = direction visée
                if (_hugging)
                {
                    // Collé au mur : on se décale le long du mur
                    var tan = new Vector2(-_wallNormal.y, _wallNormal.x);
                    _leanAxis = Vector2.Dot(tan, right) >= 0f ? tan : -tan;
                }
                else _leanAxis = right;
            }
            if (!_leanActive) return false;
            if (lean != 0) _leanSide = lean;
            float cur = Vector2.Dot(pos - _leanAnchor, _leanAxis);
            float target = 0f;
            if (lean != 0)
            {
                target = lean * LeanDistance;
                // Pas à travers un obstacle
                var hit = Physics2D.Raycast(_leanAnchor, _leanAxis * lean, LeanDistance + 0.4f, HugMask);
                if (hit.collider != null) target = lean * Mathf.Max(0f, hit.distance - 0.4f);
            }
            float diff = target - cur;
            _leanOffset = Mathf.Abs(cur);
            if (lean == 0 && Mathf.Abs(diff) < 0.04f)
            {
                _leanActive = false; _leanOffset = 0f;
                _rb.linearVelocity = _hugging ? -_wallNormal * 0.5f : Vector2.zero;
                return true;
            }
            float speed = Mathf.Clamp(diff / Time.fixedDeltaTime, -LeanSpeed, LeanSpeed);
            Vector2 vel = _leanAxis * speed;
            if (_hugging) vel += -_wallNormal * 0.5f; // reste plaqué
            _rb.linearVelocity = vel;
            return true;
        }
        public Vector2 WallNormal => _wallNormal;

        private int HugMask => visionCone != null ? (int)visionCone.ObstacleMask : Physics2D.DefaultRaycastLayers;

        private bool TryStartHug()
        {
            Vector2 pos = transform.position;
            float best = float.MaxValue;
            Vector2 normal = Vector2.zero;
            for (int i = 0; i < 16; i++)
            {
                float a = i * Mathf.PI * 2f / 16f;
                var dir = new Vector2(Mathf.Cos(a), Mathf.Sin(a));
                var hit = Physics2D.Raycast(pos, dir, Mathf.Max(hugRange, HugReach), HugMask);
                if (hit.collider != null && hit.distance < best) { best = hit.distance; normal = hit.normal; }
            }
            if (normal == Vector2.zero) return false;
            // Normale alignée sur les axes (murs droits) : glisse propre
            _wallNormal = Mathf.Abs(normal.x) > Mathf.Abs(normal.y) ? new Vector2(Mathf.Sign(normal.x), 0f) : new Vector2(0f, Mathf.Sign(normal.y));
            _hugging = true;
            _hasEdge = false;
            _wallDist = best;
            return true;
        }

        private bool WallBehind(Vector2 at) => Physics2D.Raycast(at, -_wallNormal, Mathf.Max(hugRange, HugReach), HugMask).collider != null;

        private void HugMove()
        {
            Vector2 pos = transform.position;
            Vector2 tangent = new Vector2(-_wallNormal.y, _wallNormal.x);
            float along = Vector2.Dot(_moveInput, tangent);
            // S'écarter franchement du mur = se décoller
            if (Vector2.Dot(_moveInput, _wallNormal) > 0.7f) { _hugging = false; return; }

            if (!_hasEdge)
            {
                if (!WallBehind(pos)) { _hugging = false; return; }
                // Bout du mur juste devant ? on mémorise l'angle
                if (Mathf.Abs(along) > 0.1f && !WallBehind(pos + tangent * Mathf.Sign(along) * 0.45f))
                {
                    _hasEdge = true;
                    _edgeAnchor = pos;
                    _edgeDir = tangent * Mathf.Sign(along);
                }
            }

            Vector2 vel = tangent * along * WalkSpeed * 0.9f;
            if (_hasEdge)
            {
                float out_ = Vector2.Dot(pos - _edgeAnchor, _edgeDir);
                bool pushingOut = Vector2.Dot(_moveInput, _edgeDir) > 0.1f;
                if (pushingOut)
                {
                    // Décalage limité : on dépasse de peekDistance, pas plus
                    vel = out_ < peekDistance ? _edgeDir * WalkSpeed * 0.8f : Vector2.zero;
                }
                else if (out_ > 0.02f)
                {
                    vel = -_edgeDir * WalkSpeed; // retour à couvert
                }
                else
                {
                    // Revenu à l'angle : on peut repartir le long du mur
                    if (Vector2.Dot(_moveInput, -_edgeDir) > 0.1f) _hasEdge = false;
                    vel = Vector2.Dot(_moveInput, -_edgeDir) > 0.1f ? -_edgeDir * WalkSpeed * 0.9f : Vector2.zero;
                }
            }
            // On se plaque contre le mur (aspiré s'il est encore à distance), puis légère pression pour y rester
            var wh = Physics2D.Raycast(pos, -_wallNormal, Mathf.Max(hugRange, HugReach), HugMask);
            _wallDist = wh.collider != null ? wh.distance : _wallDist;
            float pull = Mathf.Clamp((_wallDist - 0.5f) * 7f, 0.5f, 4.5f);
            vel += -_wallNormal * pull;
            _rb.linearVelocity = vel;
        }

        // ---- Repérage d'équipe : tenir un angle collé au mur signale les ennemis vus ----
        private float _nextSpotCheck;
        private float _lastHugTime = -10f;
        private float _stillSince = -1f;
        /// <summary>Tient un angle (collé au mur ou immobile) : les ennemis vus sont signalés à l'équipe.</summary>
        public bool IsHoldingAngle => Time.time <= _lastHugTime + 0.05f;

        private void SpotFromCover()
        {
            // Angle tenu : collé au mur, ou à l'instant où l'on en sort pour engager (réaction au contact)
            // ... ou immobile depuis 0,6 s (on tient l'angle patiemment)
            if (_observedSpeed < 0.3f) { if (_stillSince < 0f) _stillSince = Time.time; } else _stillSince = -1f;
            bool holding = _hugging || (_stillSince >= 0f && Time.time - _stillSince >= 0.6f);
            if (holding) _lastHugTime = Time.time;
            if (Time.time > _lastHugTime + 0.75f || IsBlind || Time.time < _nextSpotCheck) return;
            _nextSpotCheck = Time.time + 0.1f;
            foreach (var o in AllPlayers)
            {
                if (o == null || !o.IsAlive.Value || o.TeamId.Value == TeamId.Value || !CanSee(o.transform.position)) continue;
                if (IsServer) { if (!o.IsSpotted) CoverSpots++; o.SpotServer(SpotSeconds); }
                else SpotEnemyServerRpc(o.NetworkObjectId);
            }
        }

        [ServerRpc]
        private void SpotEnemyServerRpc(ulong targetId)
        {
            if (!IsAlive.Value || !NetworkManager.SpawnManager.SpawnedObjects.TryGetValue(targetId, out var no)) return;
            var o = no.GetComponent<NetworkPlayerController2D>();
            if (o == null || o.TeamId.Value == TeamId.Value) return;
            if (((Vector2)(o.transform.position - transform.position)).magnitude > ViewDistance + 1.5f) return; // contrôle de vraisemblance
            if (!o.IsSpotted) CoverSpots++;
            o.SpotServer(SpotSeconds);
        }

        private TextMesh _spotMark;

        /// <summary>« ! » au-dessus d'un ennemi visible seulement grâce au repérage de l'équipe.</summary>
        private void ShowSpottedMark(bool show)
        {
            if (Application.isBatchMode) return;
            if (show && _spotMark == null)
            {
                var go = new GameObject("SpotMark");
                go.transform.SetParent(transform, false);
                _spotMark = go.AddComponent<TextMesh>();
                var font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
                _spotMark.font = font;
                _spotMark.text = "!";
                _spotMark.fontSize = 56;
                _spotMark.characterSize = 0.12f;
                _spotMark.anchor = TextAnchor.MiddleCenter;
                _spotMark.fontStyle = FontStyle.Bold;
                _spotMark.color = new Color(1f, 0.62f, 0.15f);
                var mr = go.GetComponent<MeshRenderer>();
                mr.sharedMaterial = font.material;
                mr.sortingOrder = 20;
            }
            if (_spotMark == null) return;
            if (_spotMark.gameObject.activeSelf != show) _spotMark.gameObject.SetActive(show);
            if (show)
            {
                _spotMark.transform.SetPositionAndRotation(transform.position + new Vector3(0f, 1.05f, 0f), Quaternion.identity);
                var c = _spotMark.color; c.a = 0.65f + 0.35f * Mathf.Sin(Time.time * 10f); _spotMark.color = c;
            }
        }

        // ---- Spectateur : mort, on suit un coéquipier vivant (sa caméra et sa vision) ----
        /// <summary>Coéquipier suivi quand le joueur local est mort.</summary>
        public static NetworkPlayerController2D Spectated { get; private set; }
        /// <summary>Joueur dont on voit la vision : soi-même vivant, sinon le coéquipier suivi.</summary>
        public static NetworkPlayerController2D Viewer =>
            Local == null ? null : Local.IsAlive.Value || Spectated == null ? Local : Spectated;
        public float VisionAngle => visionCone != null ? visionCone.CurrentFovAngle : 90f;

        private void SetConeShown(bool shown)
        {
            if (visionCone != null && visionCone.gameObject.activeSelf != shown) visionCone.gameObject.SetActive(shown);
        }

        private void UpdateSpectate()
        {
            if (IsAlive.Value)
            {
                if (Spectated != null) { Spectated.SetConeShown(false); Spectated = null; }
                SetConeShown(true);
                return;
            }
            SetConeShown(false);
            bool next = !UsesBotBrain && Mouse.current != null && Mouse.current.leftButton.wasPressedThisFrame;
            if (Spectated != null && Spectated.IsAlive.Value && !next) return;

            // Coéquipier vivant suivant (dans l'ordre de la liste)
            NetworkPlayerController2D pick = null;
            int start = Spectated != null ? AllPlayers.IndexOf(Spectated) : -1;
            for (int k = 1; k <= AllPlayers.Count; k++)
            {
                var c = AllPlayers[((start + k) % AllPlayers.Count + AllPlayers.Count) % AllPlayers.Count];
                if (c != null && c != this && c.IsAlive.Value && c.TeamId.Value == TeamId.Value) { pick = c; break; }
            }
            if (pick == Spectated) return;
            if (Spectated != null) Spectated.SetConeShown(false);
            Spectated = pick;
            if (Spectated != null) Spectated.SetConeShown(true);
        }

        // ---- Bruits de pas (calculés sur chaque client à partir des positions synchronisées) ----
        private Vector2 _lastStepPos;
        private float _stepDistance;
        private float _walkStepDistance;
        private bool _stepInit;
        private float _observedSpeed, _winDist, _winTime;

        /// <summary>Court (vu de n'importe quel client) : bruyant, et le cône de vision se resserre.</summary>
        public bool IsRunningObserved => _observedSpeed > (WalkSpeed + RunSpeed) * 0.5f;
        public float ObservedSpeed => _observedSpeed;

        private void TrackFootsteps()
        {
            Vector2 p = transform.position;
            if (!_stepInit || !IsAlive.Value) { _lastStepPos = p; _stepInit = true; _stepDistance = 0f; return; }
            float moved = (p - _lastStepPos).magnitude;
            _lastStepPos = p;
            if (moved > 3f) { _stepDistance = 0f; return; } // téléportation (début de manche)
            float speed = Time.deltaTime > 0f ? moved / Time.deltaTime : 0f;
            // Vitesse mesurée sur une fenêtre de 0,25 s : la physique (50 Hz, sans interpolation) avance par à-coups
            _winDist += moved; _winTime += Time.deltaTime;
            if (_winTime >= 0.25f) { _observedSpeed = _winDist / _winTime; _winDist = 0f; _winTime = 0f; }
            // Course = bruit ; marche (Maj) = silencieux
            if (IsRunningObserved)
            {
                _stepDistance += moved;
                if (_stepDistance >= 1.5f)
                {
                    _stepDistance = 0f;
                    NoiseSystem.Emit(p, TeamId.Value, NoiseKind.Footstep);
                    if (IsLocalHuman && !Application.isBatchMode) Breachline.Audio.Sfx.PlayAt(Breachline.Audio.SfxId.Footstep, p, 0.35f);
                }
            }
            else
            {
                _stepDistance = 0f;
                // Marche : pas feutrés, audibles seulement pour soi (sensation de discrétion)
                if (IsLocalHuman && _observedSpeed > 0.4f && !Application.isBatchMode)
                {
                    _walkStepDistance += moved;
                    if (_walkStepDistance >= 1.1f)
                    {
                        _walkStepDistance = 0f;
                        Breachline.Audio.Sfx.PlayAt(Breachline.Audio.SfxId.Footstep, p, 0.07f);
                    }
                }
            }
        }

        private readonly Breachline.Combat.PositionHistory _history = new Breachline.Combat.PositionHistory();
        private float _bodyRadius;
        public float BodyRadius => _bodyRadius > 0f ? _bodyRadius : _bodyRadius = GetComponent<Collider2D>().bounds.extents.x;

        /// <summary>Server: where this player was some time ago (now for 0).</summary>
        public Vector2 PositionBefore(float seconds)
        {
            Vector2 current = transform.position;
            return seconds <= 0f ? current : _history.At(Time.timeAsDouble - seconds, current);
        }

        private void LateUpdate()
        {
            if (IsServer && IsAlive.Value) _history.Add(Time.timeAsDouble, transform.position);
            TrackFootsteps();
            // Vision selon l'arme en main (calculée partout : le serveur s'en sert pour les bots)
            if (visionCone != null && Weapon != null)
            {
                var w = Weapon.CurrentWeapon;
                // En courant, on regarde devant soi : le cône se resserre (on court pour se déplacer, pas pour combattre)
                if (IsBlind) visionCone.SetProfile(0.8f, 40f); // flash : on ne voit plus rien
                else visionCone.SetProfile(w.VisionRange, w.VisionAngle * (IsRunningObserved ? 0.82f : 1f));
            }
            if (IsOwner && IsAlive.Value) SpotFromCover();
            if (_flashUntil > 0f && Time.time >= _flashUntil)
            {
                _flashUntil = 0f;
                ApplyTeamColor(TeamId.Value);
            }

            if (!IsLocalHuman || visionCone == null) return;

            UpdateSpectate();
            if (_spriteRenderer != null) _spriteRenderer.enabled = IsAlive.Value;
            var viewer = Viewer;
            var cone = viewer != null && viewer.visionCone != null ? viewer.visionCone : visionCone;

            for (int i = 0; i < AllPlayers.Count; i++)
            {
                var other = AllPlayers[i];
                if (other == null || other == this || other._spriteRenderer == null) continue;

                bool sameTeam = other.TeamId.Value == TeamId.Value;
                bool seen = cone.CanSeePoint(other.transform.position);
                // Repéré par l'équipe (angle tenu au mur, capteur) : visible même hors de son propre champ
                bool spottedOnly = !sameTeam && !seen && other.IsAlive.Value && other.IsSpotted;
                // Les morts disparaissent pour tout le monde (pas de corps à travers lequel tirer)
                bool visible = other.IsAlive.Value && (sameTeam || seen || spottedOnly);
                other.ShowSpottedMark(spottedOnly);
                // Ennemi qui sort du champ de vision : on garde sa dernière position connue quelques secondes
                if (!visible && other._spriteRenderer.enabled && other.IsAlive.Value && IsAlive.Value && !Frozen && !Application.isBatchMode)
                    LastSeenMarker.Spawn(other._spriteRenderer, other.TeamId.Value);
                other._spriteRenderer.enabled = visible;
            }
        }
    }
}
