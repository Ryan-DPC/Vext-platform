using Breachline.Combat;
using NUnit.Framework;
using UnityEngine;

namespace Breachline.Tests
{
    public class LagCompensationTests
    {
        [Test]
        public void History_GivesThePositionBetweenTwoPoints()
        {
            var history = new PositionHistory();
            for (int i = 0; i <= 60; i++) history.Add(i / 60d, new Vector2(4.5f * i / 60f, 0f));
            Assert.AreEqual(4.5f * 0.85f, history.At(0.85d, Vector2.zero).x, 0.01f);
            Assert.AreEqual(4.5f, history.At(2d, Vector2.zero).x, 0.001f, "nothing newer: the last one");
        }

        [Test]
        public void History_IsEmptyAfterARespawn_AndStaysShort()
        {
            var history = new PositionHistory();
            for (int i = 0; i <= 600; i++) history.Add(i / 60d, new Vector2(i, 0f));
            Assert.Greater(history.At(0d, Vector2.zero).x, 560f, "old positions are forgotten");
            history.Clear();
            Assert.AreEqual(new Vector2(7f, 7f), history.At(9.9d, new Vector2(7f, 7f)));
        }

        [TestCase(0ul, 0.05f)]
        [TestCase(80ul, 0.13f)]
        [TestCase(150ul, 0.2f)]
        [TestCase(5000ul, 0.2f)] // a player cannot gain more by delaying its own packets
        public void Rewind_FollowsTheRoundTrip_UpToItsLimit(ulong roundTrip, float expected) =>
            Assert.AreEqual(expected, LagCompensation.RewindFor(roundTrip), 0.001f);

        [Test]
        public void SegmentAgainstCircle()
        {
            Assert.IsTrue(LagCompensation.HitsCircle(Vector2.zero, new Vector2(10f, 0f), new Vector2(5f, 0.3f), 0.5f, out float share));
            Assert.AreEqual(0.46f, share, 0.001f);
            Assert.IsFalse(LagCompensation.HitsCircle(Vector2.zero, new Vector2(10f, 0f), new Vector2(5f, 0.6f), 0.5f, out _), "beside");
            Assert.IsFalse(LagCompensation.HitsCircle(Vector2.zero, new Vector2(10f, 0f), new Vector2(-2f, 0f), 0.5f, out _), "behind");
            Assert.IsFalse(LagCompensation.HitsCircle(Vector2.zero, new Vector2(4f, 0f), new Vector2(5f, 0f), 0.5f, out _), "not there yet");
            Assert.IsTrue(LagCompensation.HitsCircle(Vector2.zero, new Vector2(1f, 0f), new Vector2(0.2f, 0f), 0.5f, out share), "point blank");
            Assert.AreEqual(0f, share);
        }

        /// <summary>A runner crosses the view at 8 u; the shooter aims right at what it sees, with a round trip of 184 ms.</summary>
        [Test]
        public void ShotAimedAtWhatThePlayerSees_HitsOnlyWithTheRewind()
        {
            const float bulletSpeed = 40f, runSpeed = 4.5f, dt = 0.02f;
            float viewDelay = LagCompensation.ViewDelay(184);
            var history = new PositionHistory();
            for (float t = 0f; t <= 1f; t += 1f / 60f) history.Add(t, new Vector2(8f, runSpeed * t));
            // Leads by the flight time only, as a player does
            Vector2 aim = new Vector2(8f, runSpeed * (0.6f - viewDelay + 8f / bulletSpeed)).normalized;

            bool Hits(float rewind)
            {
                for (float t = 0.6f; t < 0.95f; t += dt)
                    if (LagCompensation.HitsCircle(aim * bulletSpeed * (t - 0.6f), aim * bulletSpeed * (t - 0.6f + dt), history.At(t - rewind, Vector2.zero), 0.56f, out _)) return true;
                return false;
            }

            Assert.IsFalse(Hits(0f), "without the rewind");
            Assert.IsTrue(Hits(LagCompensation.RewindFor(184)), "with it");
        }
    }
}
