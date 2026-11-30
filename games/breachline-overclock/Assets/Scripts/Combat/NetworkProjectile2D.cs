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
        private int _teamId;
        private int _remainingBounces;
        private float _spawnTime;
        private Vector2 _velocity;

        private void Awake()
        {
            _rb = GetComponent<Rigidbody2D>();
            _rb.gravityScale = 0f;
            _rb.collisionDetectionMode = CollisionDetectionMode2D.Continuous;
        }

        public void InitializeServer(Vector2 direction, int damage, int teamId, int extraRicochets, float overrideSpeed = -1f)
        {
            if (!IsServer) return;
            _damage = damage;
            _teamId = teamId;
            _remainingBounces = Mathf.Max(0, extraRicochets);
            float moveSpeed = overrideSpeed > 0f ? overrideSpeed : speed;
            _velocity = direction.normalized * moveSpeed;
            _spawnTime = Time.time;
            _rb.linearVelocity = _velocity;
        }

        private void FixedUpdate()
        {
            if (!IsServer) return;
            if (Time.time - _spawnTime >= lifetime)
            {
                NetworkObject.Despawn(true);
            }
        }

        private void OnCollisionEnter2D(Collision2D collision)
        {
            if (!IsServer) return;

            Vector2 hitPoint = collision.contactCount > 0 ? collision.GetContact(0).point : (Vector2)transform.position;
            Vector2 hitNormal = collision.contactCount > 0 ? collision.GetContact(0).normal : -_velocity.normalized;

            var player = collision.collider.GetComponent<NetworkPlayerController2D>();
            if (player != null)
            {
                if (player.TeamId.Value != _teamId)
                {
                    player.TakeDamageServer(_damage);
                    SpawnImpactClientRpc(hitPoint, hitNormal, true);
                    NetworkObject.Despawn(true);
                }
                return;
            }

            SpawnImpactClientRpc(hitPoint, hitNormal, false);

            if (_remainingBounces > 0 && collision.contactCount > 0)
            {
                _remainingBounces--;
                _velocity = Vector2.Reflect(_velocity, hitNormal);
                _rb.linearVelocity = _velocity;
                return;
            }

            NetworkObject.Despawn(true);
        }

        [ClientRpc]
        private void SpawnImpactClientRpc(Vector2 position, Vector2 normal, bool hitPlayer)
        {
            BulletImpactVFX.SpawnImpact(position, normal, hitPlayer);
        }
    }
}
