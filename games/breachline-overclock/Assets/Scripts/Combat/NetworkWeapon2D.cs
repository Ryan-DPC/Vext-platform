using Breachline.Player;
using Unity.Netcode;
using UnityEngine;
using UnityEngine.InputSystem;

namespace Breachline.Combat
{
    [RequireComponent(typeof(NetworkPlayerController2D))]
    public class NetworkWeapon2D : NetworkBehaviour
    {
        [Header("Weapon Settings")]
        [SerializeField] private NetworkProjectile2D projectilePrefab;
        [SerializeField] private Transform muzzlePoint;

        public readonly NetworkVariable<int> WeaponIndex = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        private NetworkPlayerController2D _player;
        private float _nextFireTime;
        private float _nextFireLog;
        private static ProjectilePool _sharedPool;

        public WeaponStats CurrentWeapon => WeaponCatalog.GetByIndex(WeaponIndex.Value);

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

            if (IsOwner)
            {
                int savedWeapon = PlayerPrefs.GetInt("vext_weapon_idx", 0);
                SelectWeaponServerRpc(savedWeapon);
            }
        }

        [ServerRpc]
        public void SelectWeaponServerRpc(int weaponIndex)
        {
            WeaponIndex.Value = Mathf.Clamp(weaponIndex, 0, WeaponCatalog.All.Count - 1);
        }

        private void Update()
        {
            if (!IsOwner || !_player.IsAlive.Value || NetworkPlayerController2D.Frozen) return;

            var mouse = Mouse.current;
            bool wantFire = Breachline.Vext.VextBridge.Config.AutoPilot
                ? _player.BotWantsFire
                : mouse != null && mouse.leftButton.isPressed;
            if (!wantFire) return;

            var weapon = CurrentWeapon;
            float interval = 1f / Mathf.Max(0.5f, weapon.FireRate * _player.Modifiers.FireRateMultiplier);
            if (Time.time < _nextFireTime) return;

            _nextFireTime = Time.time + interval;
            Vector2 origin = muzzlePoint != null ? (Vector2)muzzlePoint.position : (Vector2)transform.position + (Vector2)transform.up * 0.65f;
            FireServerRpc(origin, transform.up, _player.MovementFactor);
        }

        [ServerRpc]
        private void FireServerRpc(Vector2 origin, Vector2 direction, float movementFactor)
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
                netObj.GetComponent<NetworkProjectile2D>().InitializeServer(pelletDir, dmg, _player.TeamId.Value, bounces, weapon.ProjectileSpeed, OwnerClientId);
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
