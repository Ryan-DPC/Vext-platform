using Breachline.Combat;
using NUnit.Framework;
using UnityEngine;

namespace Breachline.Tests
{
    public class ProjectileBodyTests
    {
        [Test]
        public void ClientBullet_DoesNotCarryThePlayerItCrosses()
        {
            var mode = Physics2D.simulationMode;
            var player = CreateBody("Player", new Vector2(500f, 500f), 0.41f);
            var bullet = CreateBody("Bullet", new Vector2(498f, 500f), 0.108f);
            try
            {
                Physics2D.simulationMode = SimulationMode2D.Script;
                NetworkProjectile2D.ConfigureBody(bullet, bullet.GetComponent<Collider2D>(), false);
                bullet.linearVelocity = new Vector2(24f, 0f);
                for (int i = 0; i < 25; i++) Physics2D.Simulate(0.02f);
                Assert.Greater(bullet.position.x, 505f, "the bullet went through");
                Assert.AreEqual(500f, player.position.x, 0.01f);
            }
            finally
            {
                Physics2D.simulationMode = mode;
                Object.DestroyImmediate(player.gameObject);
                Object.DestroyImmediate(bullet.gameObject);
            }
        }

        [Test]
        public void ServerBullet_IsNotSolid_ItsPathIsSwept()
        {
            var bullet = CreateBody("Bullet", Vector2.zero, 0.1f);
            var collider = bullet.GetComponent<Collider2D>();
            NetworkProjectile2D.ConfigureBody(bullet, collider, false);
            NetworkProjectile2D.ConfigureBody(bullet, collider, true); // pooled object reused by a host
            Assert.AreEqual(RigidbodyType2D.Dynamic, bullet.bodyType);
            Assert.IsTrue(collider.isTrigger);
            Object.DestroyImmediate(bullet.gameObject);
        }

        private static Rigidbody2D CreateBody(string name, Vector2 position, float radius)
        {
            var go = new GameObject(name, typeof(Rigidbody2D), typeof(CircleCollider2D));
            go.transform.position = position;
            go.GetComponent<CircleCollider2D>().radius = radius;
            var body = go.GetComponent<Rigidbody2D>();
            body.gravityScale = 0f;
            return body;
        }
    }
}
