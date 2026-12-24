using System.Collections.Generic;
using Breachline.Player;
using NUnit.Framework;
using UnityEngine;

namespace Breachline.Tests
{
    public class BotGridTests
    {
        private static readonly Vector2 Half = new Vector2(10f, 10f);
        /// <summary>A wall across the map with one gap at the top.</summary>
        private static bool OutsideWall(Vector2 p) => Mathf.Abs(p.x) > 1f || p.y > 7f;

        [Test]
        public void WalksAroundAWall_ToTheGoal()
        {
            var path = new List<Vector2>();
            Assert.IsTrue(new BotGrid(Half, 0.75f, OutsideWall).TryPath(new Vector2(-5f, -5f), new Vector2(5f, -5f), 500, path));
            Vector2 previous = new Vector2(-5f, -5f);
            float length = 0f;
            foreach (Vector2 p in path)
            {
                Assert.IsTrue(OutsideWall(p), $"{p} is in the wall");
                length += Vector2.Distance(previous, p);
                previous = p;
            }
            Assert.Less(Vector2.Distance(previous, new Vector2(5f, -5f)), 0.75f, "arrives");
            Assert.Less(length, 33f, "short way (straight lines: 26)");
        }

        [Test]
        public void StartingAgainstAWall_StillFindsTheWay()
        {
            var path = new List<Vector2>();
            Assert.IsTrue(new BotGrid(Half, 0.75f, OutsideWall).TryPath(new Vector2(-0.9f, 0f), new Vector2(5f, 0f), 500, path));
            Assert.IsNotEmpty(path);
        }

        [Test]
        public void ClosedRoom_HasNoWay()
        {
            var grid = new BotGrid(Half, 0.75f, p => Mathf.Abs(p.x) > 1f);
            Assert.IsFalse(grid.TryPath(new Vector2(-5f, 0f), new Vector2(5f, 0f), 500, new List<Vector2>()));
        }
    }
}
