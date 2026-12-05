using Breachline.Player;
using Unity.Netcode;
using UnityEngine;

namespace Breachline.Combat
{
    [RequireComponent(typeof(Rigidbody2D), typeof(Collider2D))]
    public class NetworkProjectile2D : NetworkBehaviour
    {
        [SerializeField] private float speed = 24f;
        [SerializeField] private float lifetime = 2.5f;

        private Rigidbody2D _rb;
        private int _damage;
        private bool _crit;
        private float _critMult = 1f, _fStart = 999f, _fEnd = 999f, _fMin = 1f;
        private Vector2 _origin;
        private ulong _attacker = ulong.MaxValue;
        /// <summary>Statistiques serveur pour l'auto-test (plombs ayant touché un ennemi).</summary>
        public static int PelletsHit;
        private int _teamId;
        private int _remainingBounces;
        private float _spawnTime;
        private Vector2 _velocity;
        private static float _nextImpactLog;
        private const int ProjectileLayer = 2;

        // Vitesse diffusée aux clients (le projectile n'a pas de NetworkTransform)
        private readonly NetworkVariable<Vector2> _netVelocity = new NetworkVariable<Vector2>(
            Vector2.zero, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        public override void OnNetworkSpawn()
        {
            if (IsServer) return;
            _rb.bodyType = RigidbodyType2D.Kinematic;
            _rb.linearVelocity = _netVelocity.Value;
            _netVelocity.OnValueChanged += OnNetVelocityChanged;
        }

        public override void OnNetworkDespawn()
        {
            _netVelocity.OnValueChanged -= OnNetVelocityChanged;
        }

        private void OnNetVelocityChanged(Vector2 _, Vector2 v)
        {
            if (!IsServer) _rb.linearVelocity = v;
        }

        private void Awake()
        {
            _rb = GetComponent<Rigidbody2D>();
            _rb.gravityScale = 0f;
            // Les balles ne se percutent pas entre elles (couche « Ignore Raycast », sans collision interne)
            gameObject.layer = ProjectileLayer;
            Physics2D.IgnoreLayerCollision(ProjectileLayer, ProjectileLayer, true);
            _rb.collisionDetectionMode = CollisionDetectionMode2D.Continuous;
        }

        /// <summary>Tir à la tête et chute des dégâts (appelé juste après InitializeServer).</summary>
        public void SetHitModel(bool crit, float critMult, float falloffStart, float falloffEnd, float falloffMin)
        {
            _crit = crit; _critMult = critMult; _fStart = falloffStart; _fEnd = falloffEnd; _fMin = falloffMin;
        }

        public void InitializeServer(Vector2 direction, int damage, int teamId, int extraRicochets, float overrideSpeed = -1f, ulong attackerClientId = ulong.MaxValue)
        {
            if (!IsServer) return;
            _damage = damage;
            _crit = false; _critMult = 1f; _fStart = 999f; _fEnd = 999f; _fMin = 1f;
            _origin = transform.position;
            _attacker = attackerClientId;
            _teamId = teamId;
            _remainingBounces = Mathf.Max(0, extraRicochets);
            float moveSpeed = overrideSpeed > 0f ? overrideSpeed : speed;
            _velocity = direction.normalized * moveSpeed;
            _spawnTime = Time.time;
            _rb.linearVelocity = _velocity;
            _netVelocity.Value = _velocity;
        }

        private void FixedUpdate()
        {
            if (!IsServer || !IsSpawned) return;
            if (Time.time - _spawnTime >= lifetime)
            {
                NetworkObject.Despawn(true);
            }
        }

        private void OnCollisionEnter2D(Collision2D collision)
        {
            // Plusieurs contacts dans la même étape physique : ne pas despawn deux fois (« Object is not spawned »)
            if (!IsServer || !IsSpawned) return;

            Vector2 hitPoint = collision.contactCount > 0 ? collision.GetContact(0).point : (Vector2)transform.position;
            Vector2 hitNormal = collision.contactCount > 0 ? collision.GetContact(0).normal : -_velocity.normalized;

            var player = collision.collider.GetComponent<NetworkPlayerController2D>();
            if (player != null)
            {
                if (player.TeamId.Value != _teamId)
                {
                    PelletsHit++;
                    float dist = (hitPoint - _origin).magnitude;
                    float fall = dist <= _fStart || _fEnd <= _fStart ? 1f : Mathf.Lerp(1f, _fMin, Mathf.Clamp01((dist - _fStart) / (_fEnd - _fStart)));
                    float dmgF = _damage * fall * (_crit ? _critMult : 1f);
                    player.TakeDamageServer(Mathf.Max(1, Mathf.RoundToInt(dmgF)), _attacker, _crit);
                    SpawnImpactClientRpc(hitPoint, hitNormal, true);
                    NetworkObject.Despawn(true);
                }
                return;
            }

            if (Breachline.Vext.VextBridge.Config.IsBot && Time.time >= _nextImpactLog)
            {
                _nextImpactLog = Time.time + 5f;
                Debug.Log($"[Projectile] impact sur {collision.collider.name} à {hitPoint}");
            }
            SpawnImpactClientRpc(hitPoint, hitNormal, false);

            if (_remainingBounces > 0 && collision.contactCount > 0)
            {
                _remainingBounces--;
                _velocity = Vector2.Reflect(_velocity, hitNormal);
                _rb.linearVelocity = _velocity;
                _netVelocity.Value = _velocity;
                return;
            }

            NetworkObject.Despawn(true);
        }

        [ClientRpc]
        private void SpawnImpactClientRpc(Vector2 position, Vector2 normal, bool hitPlayer)
        {
            BulletImpactVFX.SpawnImpact(position, normal, hitPlayer);
            Breachline.Audio.Sfx.PlayAt(hitPlayer ? Breachline.Audio.SfxId.HitFlesh : Breachline.Audio.SfxId.Ricochet, position, hitPlayer ? 1f : 0.3f);
        }
    }
}
