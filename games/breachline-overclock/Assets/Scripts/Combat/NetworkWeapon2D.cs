using Breachline.Player;
using Unity.Netcode;
using UnityEngine;
using UnityEngine.InputSystem;

namespace Breachline.Combat
{
    /// <summary>
    /// Équipement du joueur : or, arme principale achetée, pistolet gratuit, arme en main.
    /// L'achat se fait pendant la phase d'achat (début de manche, joueurs immobiles).
    /// L'arme principale est conservée si l'on survit à la manche, perdue si l'on meurt.
    /// </summary>
    [RequireComponent(typeof(NetworkPlayerController2D))]
    public class NetworkWeapon2D : NetworkBehaviour
    {
        [Header("Weapon Settings")]
        [SerializeField] private NetworkProjectile2D projectilePrefab;
        [SerializeField] private Transform muzzlePoint;

        /// <summary>Arme en main (index du catalogue).</summary>
        public readonly NetworkVariable<int> WeaponIndex = new NetworkVariable<int>(
            -1, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        /// <summary>Arme principale achetée (-1 = aucune).</summary>
        public readonly NetworkVariable<int> PrimaryIndex = new NetworkVariable<int>(
            -1, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        /// <summary>Or disponible.</summary>
        public readonly NetworkVariable<int> Credits = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        private NetworkPlayerController2D _player;
        private float _nextFireTime;
        private float _nextFireLog;
        private static ProjectilePool _sharedPool;
        // Achat de la phase en cours (remboursable tant que la phase d'achat dure)
        private int _boughtThisPhase = -1;
        private int _paidThisPhase;

        public const int MaxCredits = 9000;

        public WeaponStats CurrentWeapon => WeaponCatalog.GetByIndex(WeaponIndex.Value >= 0 ? WeaponIndex.Value : WeaponCatalog.SidearmIndex);
        public bool HoldingPrimary => PrimaryIndex.Value >= 0 && WeaponIndex.Value == PrimaryIndex.Value;

        private void Awake()
        {
            _player = GetComponent<NetworkPlayerController2D>();
        }

        public override void OnNetworkSpawn()
        {
            if (projectilePrefab != null && _sharedPool == null)
            {
                var poolGo = new GameObject("ProjectilePool");
                _sharedPool = poolGo.AddComponent<ProjectilePool>();
                _sharedPool.Initialize(projectilePrefab.gameObject);
            }
            if (IsServer && WeaponIndex.Value < 0) WeaponIndex.Value = WeaponCatalog.SidearmIndex;
        }

        // ---------- Économie / achat (serveur) ----------

        public void ResetEconomyServer(int startCredits)
        {
            if (!IsServer) return;
            Credits.Value = startCredits;
            PrimaryIndex.Value = -1;
            WeaponIndex.Value = WeaponCatalog.SidearmIndex;
            _boughtThisPhase = -1;
        }

        public void AddCreditsServer(int amount)
        {
            if (!IsServer) return;
            Credits.Value = Mathf.Clamp(Credits.Value + amount, 0, MaxCredits);
        }

        /// <summary>Début de phase d'achat : les achats précédents ne sont plus remboursables.</summary>
        public void BeginBuyPhaseServer()
        {
            _boughtThisPhase = -1;
            _paidThisPhase = 0;
        }

        /// <summary>Mort : on perd l'arme principale.</summary>
        public void OnDeathServer()
        {
            if (!IsServer) return;
            PrimaryIndex.Value = -1;
            WeaponIndex.Value = WeaponCatalog.SidearmIndex;
        }

        /// <summary>Achat (interface, bots). Renvoie vrai si la demande a été envoyée / acceptée.</summary>
        public void RequestBuy(int weaponIndex)
        {
            if (IsServer) BuyServer(weaponIndex);
            else BuyServerRpc(weaponIndex);
        }

        [ServerRpc]
        private void BuyServerRpc(int weaponIndex) => BuyServer(weaponIndex);

        public bool BuyServer(int weaponIndex)
        {
            var mgr = Breachline.Game.MatchManager2v2.Instance;
            if (mgr == null || !mgr.BuyPhaseActive || !_player.IsAlive.Value) return false;
            if (!WeaponCatalog.InShop(weaponIndex) || weaponIndex == PrimaryIndex.Value) return false;
            // Changer d'avis pendant la phase d'achat rembourse l'achat précédent
            int refund = _boughtThisPhase >= 0 && PrimaryIndex.Value == _boughtThisPhase ? _paidThisPhase : 0;
            int price = WeaponCatalog.GetByIndex(weaponIndex).Price;
            if (Credits.Value + refund < price) return false;
            Credits.Value = Credits.Value + refund - price;
            PrimaryIndex.Value = weaponIndex;
            WeaponIndex.Value = weaponIndex;
            _boughtThisPhase = weaponIndex;
            _paidThisPhase = price;
            Debug.Log($"[Achat] {_player.PlayerName.Value} achète {WeaponCatalog.GetByIndex(weaponIndex).Name} ({price} or, reste {Credits.Value})");
            return true;
        }

        /// <summary>Changer d'arme : 0 = principale, 1 = pistolet.</summary>
        public void RequestSwitch(int slot)
        {
            if (IsServer) SwitchServer(slot);
            else SwitchServerRpc(slot);
        }

        [ServerRpc]
        private void SwitchServerRpc(int slot) => SwitchServer(slot);

        private void SwitchServer(int slot)
        {
            int target = slot == 0 && PrimaryIndex.Value >= 0 ? PrimaryIndex.Value : WeaponCatalog.SidearmIndex;
            if (WeaponIndex.Value != target)
            {
                WeaponIndex.Value = target;
                _nextFireTime = Time.time + 0.45f; // temps de sortie de l'arme
            }
        }

        // ---------- Tir ----------

        private void Update()
        {
            if (!IsOwner || !_player.IsAlive.Value) return;
            bool brain = _player.UsesBotBrain;

            // Changement d'arme (joueur humain) : 1 / 2 ou molette
            if (!brain && _player.IsLocalHuman)
            {
                var kb = Keyboard.current;
                var mouseW = Mouse.current;
                if (kb != null && kb.digit1Key.wasPressedThisFrame) RequestSwitch(0);
                else if (kb != null && kb.digit2Key.wasPressedThisFrame) RequestSwitch(1);
                else if (mouseW != null && Mathf.Abs(mouseW.scroll.ReadValue().y) > 0.1f && PrimaryIndex.Value >= 0)
                    RequestSwitch(HoldingPrimary ? 1 : 0);
            }

            if (NetworkPlayerController2D.Frozen) return;
            var mouse = Mouse.current;
            bool wantFire = brain ? _player.BotWantsFire : mouse != null && mouse.leftButton.isPressed;
            if (!wantFire) return;
            // Pas de tir à travers l'interface d'achat
            if (!brain && Breachline.UI.BreachlineHudAndDraftUI.PointerOverUi) return;

            var weapon = CurrentWeapon;
            float interval = 1f / Mathf.Max(0.5f, weapon.FireRate * _player.Modifiers.FireRateMultiplier);
            if (Time.time < _nextFireTime) return;

            _nextFireTime = Time.time + interval;
            Vector2 origin = muzzlePoint != null ? (Vector2)muzzlePoint.position : (Vector2)transform.position + (Vector2)transform.up * 0.65f;
            if (IsServer) FireServer(origin, transform.up, _player.MovementFactor);
            else FireServerRpc(origin, transform.up, _player.MovementFactor);
        }

        [ServerRpc]
        private void FireServerRpc(Vector2 origin, Vector2 direction, float movementFactor) => FireServer(origin, direction, movementFactor);

        private void FireServer(Vector2 origin, Vector2 direction, float movementFactor)
        {
            if (!_player.IsAlive.Value || projectilePrefab == null)
            {
                if (projectilePrefab == null) Debug.LogWarning("[Weapon] Aucun prefab de projectile");
                return;
            }
            if (Breachline.Vext.VextBridge.Config.IsBot && Time.time >= _nextFireLog)
            {
                _nextFireLog = Time.time + 5f;
                Debug.Log($"[Weapon] {_player.PlayerName.Value} tire depuis {origin} vers {direction}");
            }
            if (direction.sqrMagnitude < 0.001f) return;

            var weapon = CurrentWeapon;
            Vector2 baseDir = direction.normalized;
            int dmg = Mathf.RoundToInt(weapon.DamagePerPellet * _player.Modifiers.DamageMultiplier);
            int bounces = _player.Modifiers.ExtraRicochets + weapon.BonusRicochets;

            for (int i = 0; i < weapon.Pellets; i++)
            {
                float totalSpread = SpreadFor(weapon, Mathf.Clamp(movementFactor, 0f, 1.4f));
                float spread = totalSpread > 0f ? Random.Range(-totalSpread * 0.5f, totalSpread * 0.5f) : 0f;
                PelletsFired++;
                Vector2 pelletDir = Quaternion.Euler(0f, 0f, spread) * baseDir;

                var netObj = _sharedPool != null
                    ? _sharedPool.GetFromPool(origin, Quaternion.identity)
                    : Instantiate(projectilePrefab, origin, Quaternion.identity).NetworkObject;
                netObj.Spawn(true);
                netObj.GetComponent<NetworkProjectile2D>().InitializeServer(pelletDir, dmg, _player.TeamId.Value, bounces, weapon.ProjectileSpeed, NetworkObjectId);
            }

            MuzzleFlashClientRpc(origin, baseDir);
        }

        /// <summary>Dispersion totale (degrés) : précise à l'arrêt, imprécise en mouvement — on s'arrête pour tirer.</summary>
        public static float SpreadFor(WeaponStats weapon, float movementFactor)
        {
            float movePenalty = weapon.Pellets > 1 ? weapon.SpreadDegrees * 0.45f : 9f;
            return weapon.SpreadDegrees + movePenalty * movementFactor;
        }

        /// <summary>Dispersion actuelle du joueur local (pour le viseur).</summary>
        public float CurrentSpread => SpreadFor(CurrentWeapon, _player != null ? _player.MovementFactor : 0f);

        /// <summary>Statistiques serveur pour l'auto-test (plombs tirés).</summary>
        public static int PelletsFired;

        [ClientRpc]
        private void MuzzleFlashClientRpc(Vector2 origin, Vector2 direction)
        {
            BulletImpactVFX.SpawnMuzzleFlash(origin, direction);
            NoiseSystem.Emit(origin, _player.TeamId.Value, NoiseKind.Shot);
            Breachline.Audio.Sfx.PlayAt(CurrentWeapon.Pellets > 1 ? Breachline.Audio.SfxId.ShotHeavy : Breachline.Audio.SfxId.Shot, origin);
        }
    }
}
