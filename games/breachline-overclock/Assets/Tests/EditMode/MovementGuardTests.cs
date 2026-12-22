using Breachline.Player;
using NUnit.Framework;
using UnityEngine;

namespace Breachline.Tests
{
    public class MovementGuardTests
    {
        private const float RunSpeed = 3.1f;
        private const float DashSpeed = 11f;
        private const float DashSeconds = 0.18f;
        private const float Dt = 1f / 30f;

        private static MovementGuard At(Vector2 position)
        {
            var guard = new MovementGuard();
            guard.Reset(position);
            return guard;
        }

        [Test]
        public void HonestRun_WithTwoDashes_IsAccepted()
        {
            var guard = At(Vector2.zero);
            float x = 0f;
            for (float t = 0f; t < 10f; t += Dt)
            {
                bool dashing = (t >= 1f && t < 1f + DashSeconds) || (t >= 3.5f && t < 3.5f + DashSeconds);
                x += (dashing ? DashSpeed : RunSpeed) * Dt;
                Assert.IsTrue(guard.Step(new Vector2(x, 0f), RunSpeed, Dt), $"refused at t={t:0.00}");
            }
        }

        [Test]
        public void LeaningLeftAndRight_IsAccepted()
        {
            var guard = At(Vector2.zero);
            for (int i = 0; i < 300; i++)
                Assert.IsTrue(guard.Step(new Vector2(i % 2 == 0 ? 0.8f : -0.8f, 0f), RunSpeed, Dt));
        }

        [Test]
        public void HalfSecondWithoutPackets_IsAccepted()
        {
            var guard = At(Vector2.zero);
            for (int i = 0; i < 15; i++) Assert.IsTrue(guard.Step(Vector2.zero, RunSpeed, Dt));
            Assert.IsTrue(guard.Step(new Vector2(RunSpeed * 0.5f, 0f), RunSpeed, Dt));
        }

        [Test]
        public void ServerHitch_IsAccepted()
        {
            Assert.IsTrue(At(Vector2.zero).Step(new Vector2(RunSpeed * 2f, 0f), RunSpeed, 2f));
        }

        [Test]
        public void Teleport_IsRefused_AndKeepsTheLastValidPosition()
        {
            var guard = At(Vector2.one);
            Assert.IsFalse(guard.Step(new Vector2(12f, 1f), RunSpeed, Dt));
            Assert.AreEqual(Vector2.one, guard.LastValid);
        }

        [TestCase(1.5f)]
        [TestCase(2f)]
        [TestCase(4f)]
        public void SpeedHack_IsRefused(float factor)
        {
            var guard = At(Vector2.zero);
            float x = 0f;
            for (float t = 0f; t < 5f; t += Dt)
            {
                x += RunSpeed * factor * Dt;
                if (!guard.Step(new Vector2(x, 0f), RunSpeed, Dt)) return;
            }
            Assert.Fail($"x{factor} speed was never refused");
        }

        [TestCase(0f, 0f, true)]
        [TestCase(2.4f, 0f, true)]
        [TestCase(3f, 0f, false)]
        [TestCase(0f, -3f, false)]
        [TestCase(float.NaN, 0f, false)]
        public void IsInside_ChecksTheCampArea(float x, float y, bool expected)
        {
            var camp = new Bounds(Vector3.zero, new Vector3(4f, 4f, 0f));
            Assert.AreEqual(expected, MovementGuard.IsInside(camp, new Vector2(x, y), 0.5f));
        }

        [Test]
        public void NonFinitePosition_IsRefused()
        {
            Assert.IsFalse(At(Vector2.zero).Step(new Vector2(float.NaN, 0f), RunSpeed, Dt));
            Assert.IsFalse(At(Vector2.zero).Step(new Vector2(0f, float.PositiveInfinity), RunSpeed, Dt));
        }
    }
}
