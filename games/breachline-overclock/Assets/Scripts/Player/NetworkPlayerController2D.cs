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
        [Header("Movement")]
        [SerializeField] private float baseMoveSpeed = 6.5f;
        [SerializeField] private float dashSpeed = 18f;
        [SerializeField] private float dashDuration = 0.14f;
        [SerializeField] private float baseDashCooldown = 2.2f;
        [SerializeField] private int baseMaxHealth = 100;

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

        private Rigidbody2D _rb;
        private SpriteRenderer _spriteRenderer;
        private Camera _mainCam;
        private PlayerModifiers _modifiers = PlayerModifiers.Default;

        private Vector2 _moveInput;
        private float _dashTimer;
        private float _dashCooldownTimer;
        private Vector2 _dashDir;

        public PlayerModifiers Modifiers => _modifiers;
        public int MaxHealth => Mathf.Max(25, baseMaxHealth + _modifiers.MaxHealthBonus);

        /// <summary>Le joueur contrôlé sur cette machine (null dans le menu).</summary>
        public static NetworkPlayerController2D Local { get; private set; }

        private float _flashUntil;
        private const int AliveSortingOrder = 4;
        private const int DeadSortingOrder = 2;

        private static readonly System.Collections.Generic.List<NetworkPlayerController2D> AllPlayers =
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
            if (!AllPlayers.Contains(this)) AllPlayers.Add(this);
            TeamId.OnValueChanged += OnTeamChanged;
            SkinIndex.OnValueChanged += OnSkinChanged;
            Health.OnValueChanged += OnHealthChanged;
            IsAlive.OnValueChanged += OnAliveChanged;
            ApplyTeamColor(TeamId.Value);
            if (!Application.isBatchMode) Breachline.UI.PlayerOverheadUI.Attach(this);

            if (IsOwner)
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
            bool seen = IsOwner || (_spriteRenderer != null && _spriteRenderer.enabled);
            if (!seen) return;
            _flashUntil = Time.time + 0.09f;
            if (_spriteRenderer != null) _spriteRenderer.color = Color.white;
            Breachline.UI.DamagePopup.Spawn(GetInstanceID(), transform.position, previous - current, IsOwner);
            if (IsOwner) Breachline.UI.CameraFollow2D.Shake(0.12f + 0.004f * (previous - current));
        }

        private void OnAliveChanged(bool previous, bool alive)
        {
            ApplyTeamColor(TeamId.Value);
            if (!alive && !Application.isBatchMode)
            {
                bool seen = IsOwner || (_spriteRenderer != null && _spriteRenderer.enabled);
                if (seen) Breachline.Audio.Sfx.PlayAt(Breachline.Audio.SfxId.Death, transform.position);
                if (seen) Breachline.Combat.BulletImpactVFX.SpawnDeath(transform.position, OperatorSkins.ResolveColor(SkinIndex.Value, TeamId.Value));
                if (IsOwner) Breachline.UI.CameraFollow2D.Shake(0.35f);
            }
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
            string safe = string.IsNullOrWhiteSpace(playerName) ? $"Player_{OwnerClientId}" : playerName.Trim();
            if (safe.Length > 48) safe = safe.Substring(0, 48);
            PlayerName.Value = safe;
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

        public void ResetForRoundServer(Vector2 spawnPos)
        {
            if (!IsServer) return;
            int maxHp = Mathf.Max(25, baseMaxHealth + _modifiers.MaxHealthBonus);
            Health.Value = maxHp;
            IsAlive.Value = true;
            TeleportClientRpc(spawnPos);
        }

        [ClientRpc]
        private void TeleportClientRpc(Vector2 spawnPos)
        {
            transform.position = spawnPos;
            if (_rb != null) _rb.linearVelocity = Vector2.zero;
        }

        public void TakeDamageServer(int rawDamage, ulong attackerClientId = ulong.MaxValue)
        {
            if (!IsServer || !IsAlive.Value) return;
            int next = Mathf.Max(0, Health.Value - rawDamage);
            Health.Value = next;
            Debug.Log($"[Match] {PlayerName.Value} touché : -{rawDamage} PV ({next} restants)");
            if (next <= 0)
            {
                IsAlive.Value = false;
                string killerName = "?";
                int killerTeam = -1;
                if (NetworkManager != null && NetworkManager.ConnectedClients.TryGetValue(attackerClientId, out var client)
                    && client.PlayerObject != null)
                {
                    var killer = client.PlayerObject.GetComponent<NetworkPlayerController2D>();
                    if (killer != null) { killerName = killer.PlayerName.Value.ToString(); killerTeam = killer.TeamId.Value; }
                }
                Debug.Log($"[Match] {killerName} élimine {PlayerName.Value}");
                KilledClientRpc(killerName, killerTeam);
            }
        }

        /// <summary>Élimination (tueur, équipe du tueur, victime, équipe de la victime) — pour le fil des éliminations.</summary>
        public static event System.Action<string, int, string, int> OnKill;

        [ClientRpc]
        private void KilledClientRpc(FixedString64Bytes killerName, int killerTeam)
        {
            OnKill?.Invoke(killerName.ToString(), killerTeam, PlayerName.Value.ToString(), TeamId.Value);
        }

        /// <summary>Recharge du dash restante, de 1 (vient d'être utilisé) à 0 (prêt). Joueur local uniquement.</summary>
        public float DashCooldown01
        {
            get
            {
                float total = baseDashCooldown * _modifiers.DashCooldownMultiplier;
                return total > 0f ? Mathf.Clamp01(_dashCooldownTimer / total) : 0f;
            }
        }

        private void StartDash(Vector2 dir)
        {
            _dashDir = dir.normalized;
            _dashTimer = dashDuration;
            _dashCooldownTimer = baseDashCooldown * _modifiers.DashCooldownMultiplier;
            Breachline.Audio.Sfx.PlayAt(Breachline.Audio.SfxId.Dash, transform.position, 0.7f);
        }

        // ---- Bot (ami simulé lancé avec --vext-bot) ----
        private float _botNextDecision;
        private float _botStuckTimer;
        private float _botStrafeSign = 1f;
        private Vector2 _botWander;

        /// <summary>Vrai quand le bot veut tirer (lu par NetworkWeapon2D).</summary>
        public bool BotWantsFire { get; private set; }

        private void BotUpdate()
        {
            if (_dashTimer > 0f) _dashTimer -= Time.deltaTime;
            if (_dashCooldownTimer > 0f) _dashCooldownTimer -= Time.deltaTime;

            if (Time.time >= _botNextDecision)
            {
                _botNextDecision = Time.time + Random.Range(0.8f, 1.8f);
                _botWander = Random.insideUnitCircle.normalized;
                // Se dirige à peu près vers l'ennemi vivant le plus proche (avec un écart pour contourner les murs)
                NetworkPlayerController2D closest = null;
                float bestD = float.MaxValue;
                foreach (var other in AllPlayers)
                {
                    if (other == null || other == this || !other.IsAlive.Value || other.TeamId.Value == TeamId.Value) continue;
                    float d = ((Vector2)other.transform.position - (Vector2)transform.position).sqrMagnitude;
                    if (d < bestD) { bestD = d; closest = other; }
                }
                if (closest != null && _botStuckTimer <= 0f && Random.value < 0.75f)
                {
                    Vector2 toEnemy = ((Vector2)closest.transform.position - (Vector2)transform.position).normalized;
                    _botWander = (Vector2)(Quaternion.Euler(0f, 0f, Random.Range(-55f, 55f)) * toEnemy);
                }
                _botStrafeSign = Random.value < 0.5f ? -1f : 1f;
            }

            // Ennemi visible le plus proche (dans le cône de vision, sans mur entre les deux)
            NetworkPlayerController2D target = null;
            float best = float.MaxValue;
            foreach (var other in AllPlayers)
            {
                if (other == null || other == this || !other.IsAlive.Value || other.TeamId.Value == TeamId.Value) continue;
                float d = ((Vector2)other.transform.position - (Vector2)transform.position).sqrMagnitude;
                bool seen = visionCone == null || visionCone.CanSeePoint(other.transform.position);
                if (seen && d < best) { best = d; target = other; }
            }

            Vector2 aim;
            if (target != null)
            {
                Vector2 to = (Vector2)target.transform.position - (Vector2)transform.position;
                aim = to;
                Vector2 strafe = new Vector2(-to.y, to.x).normalized * _botStrafeSign;
                Vector2 approach = to.magnitude > 8f ? to.normalized : (to.magnitude < 4f ? -to.normalized : Vector2.zero);
                _moveInput = (strafe + approach).normalized;
                BotWantsFire = true;
                // Esquive latérale de temps en temps (teste aussi l'indicateur de dash)
                if (_dashCooldownTimer <= 0f && Random.value < 0.6f * Time.deltaTime) StartDash(strafe);
            }
            else
            {
                _moveInput = _botWander;
                aim = _botWander;
                BotWantsFire = false;
            }

            // Bloqué contre un mur : nouvelle direction
            if (_rb != null && _moveInput.sqrMagnitude > 0.01f && _rb.linearVelocity.sqrMagnitude < 0.5f)
            {
                _botStuckTimer += Time.deltaTime;
                if (_botStuckTimer > 0.35f) { _botStuckTimer = 0f; _botNextDecision = 0f; }
            }
            else _botStuckTimer = 0f;

            if (aim.sqrMagnitude > 0.001f)
            {
                float angle = Mathf.Atan2(aim.y, aim.x) * Mathf.Rad2Deg - 90f;
                transform.rotation = Quaternion.Slerp(transform.rotation, Quaternion.Euler(0f, 0f, angle), Time.deltaTime * 10f);
            }

            if (Time.time >= _botNextLog)
            {
                _botNextLog = Time.time + 10f;
                Debug.Log($"[Bot] pos={(Vector2)transform.position} vit={(_rb != null ? _rb.linearVelocity.magnitude : 0f):0.0} cible={(target != null ? target.PlayerName.Value.ToString() : "-")} pv={Health.Value} joueurs={AllPlayers.Count}");
            }
        }
        private float _botNextLog;

        private void Update()
        {
            if (!IsOwner || !IsAlive.Value)
            {
                BotWantsFire = false;
                return;
            }
            if (VextBridge.Config.AutoPilot)
            {
                BotUpdate();
                return;
            }

            var kb = Keyboard.current;
            var mouse = Mouse.current;
            if (kb == null) return;

            float x = (kb.dKey.isPressed ? 1f : 0f) - (kb.aKey.isPressed ? 1f : 0f);
            float y = (kb.wKey.isPressed ? 1f : 0f) - (kb.sKey.isPressed ? 1f : 0f);
            _moveInput = new Vector2(x, y).normalized;

            if (_dashCooldownTimer > 0f) _dashCooldownTimer -= Time.deltaTime;
            if (_dashTimer > 0f) _dashTimer -= Time.deltaTime;

            if (kb.spaceKey.wasPressedThisFrame && _dashCooldownTimer <= 0f && _moveInput.sqrMagnitude > 0.01f)
            {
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

        private void FixedUpdate()
        {
            if (!IsOwner || !IsAlive.Value)
            {
                if (IsOwner) _rb.linearVelocity = Vector2.zero;
                return;
            }

            if (_dashTimer > 0f)
            {
                _rb.linearVelocity = _dashDir * dashSpeed;
            }
            else
            {
                _rb.linearVelocity = _moveInput * (baseMoveSpeed * _modifiers.MoveSpeedMultiplier);
            }
        }

        private void LateUpdate()
        {
            if (_flashUntil > 0f && Time.time >= _flashUntil)
            {
                _flashUntil = 0f;
                ApplyTeamColor(TeamId.Value);
            }

            if (!IsOwner || visionCone == null) return;

            for (int i = 0; i < AllPlayers.Count; i++)
            {
                var other = AllPlayers[i];
                if (other == null || other == this || other._spriteRenderer == null) continue;

                bool sameTeam = other.TeamId.Value == TeamId.Value;
                bool visible = sameTeam || visionCone.CanSeePoint(other.transform.position);
                other._spriteRenderer.enabled = visible;
            }
        }
    }
}
