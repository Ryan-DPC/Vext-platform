using Breachline.Player;
using NUnit.Framework;
using UnityEngine;

namespace Breachline.Tests
{
    public class WallCheckTests
    {
        private const int Obstacle = 8;
        private const int Mask = 1 << Obstacle;
        /// <summary>Far from the map, in case a scene is open.</summary>
        private static readonly Vector2 Origin = new Vector2(900f, 900f);
        private GameObject _wall;

        [SetUp]
        public void CreateWall()
        {
            // 0.8 thick and 10 long, like the inner walls of the house map
            _wall = new GameObject("Wall", typeof(BoxCollider2D)) { layer = Obstacle };
            _wall.transform.position = Origin;
            _wall.transform.localScale = new Vector3(0.8f, 10f, 1f);
            Physics2D.SyncTransforms();
        }

        [TearDown]
        public void DestroyWall() => Object.DestroyImmediate(_wall);

        private static bool CanWalk(float fromX, float fromY, float toX, float toY) =>
            WallCheck.CanWalk(Origin + new Vector2(fromX, fromY), Origin + new Vector2(toX, toY), Mask);

        [TestCase(0f)]
        [TestCase(3f)]
        [TestCase(-4.2f)]
        public void CrossingTheWall_IsRefused(float y) => Assert.IsFalse(CanWalk(-0.9f, y, 0.9f, y));

        [Test]
        public void EnteringTheWall_IsRefused() => Assert.IsFalse(CanWalk(-0.9f, 0f, 0f, 0f));

        [Test]
        public void WalkingAlongOrAwayFromTheWall_IsAccepted()
        {
            Assert.IsTrue(CanWalk(-0.82f, -3f, -0.82f, 3f));
            Assert.IsTrue(CanWalk(-0.82f, 0f, -3f, 0f));
        }

        [Test]
        public void CuttingACorner_AfterLatePackets_IsAccepted() => Assert.IsTrue(CanWalk(-0.82f, 4.4f, 0.3f, 5.5f));

        [Test]
        public void GoingAroundTheEnd_AfterLatePackets_IsAccepted() => Assert.IsTrue(CanWalk(-0.82f, 4.8f, 0.82f, 4.8f));

        [Test]
        public void MapRebuiltOverThePlayer_DoesNotTrapIt() => Assert.IsTrue(CanWalk(0f, 0f, 1.5f, 0f));

        [Test]
        public void OtherLayers_AreIgnored()
        {
            _wall.layer = 0;
            Assert.IsTrue(CanWalk(-0.9f, 0f, 0.9f, 0f));
        }
    }
}
