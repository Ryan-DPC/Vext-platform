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
            guard.GrantDashes(2f * DashSpeed * (DashSeconds + 0.02f));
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

        /// <summary>
        /// Position of an honest player running for 30 s with two dashes and sharp turns, seen by the server through a
        /// network with delay, jitter, lost packets and freezes.
        /// </summary>
        [TestCase(0.04f, 0.02f, 0f, 0f)]
        [TestCase(0.1f, 0.1f, 0.05f, 0f)]
        [TestCase(0.15f, 0.15f, 0.1f, 0.3f)]
        [TestCase(0.2f, 0.05f, 0.2f, 0.4f)]
        public void HonestRun_OverABadNetwork_IsAccepted(float delay, float jitter, float loss, float freeze)
        {
            const float step = 0.02f;
            for (int seed = 0; seed < 50; seed++)
            {
                var random = new System.Random(seed);
                double Next() => random.NextDouble();
                var arrivals = new System.Collections.Generic.List<(float at, float sent, Vector2 position)>();
                Vector2 position = Vector2.zero, direction = Vector2.right;
                float firstDash = 2f + (float)Next() * 8f, secondDash = firstDash + 2.5f, freezeAt = firstDash - 0.1f + (float)Next();
                for (int i = 0; i < 1500; i++)
                {
                    float t = i * step;
                    if (Next() < 0.01) { double angle = Next() * System.Math.PI * 2d; direction = new Vector2((float)System.Math.Cos(angle), (float)System.Math.Sin(angle)); }
                    bool dashing = (t >= firstDash && t < firstDash + DashSeconds) || (t >= secondDash && t < secondDash + DashSeconds);
                    position += direction * ((dashing ? DashSpeed : RunSpeed) * step);
                    if (Next() < loss) continue;
                    float at = t + delay + (float)Next() * jitter;
                    if (at >= freezeAt && at < freezeAt + freeze) at = freezeAt + freeze;
                    arrivals.Add((at, t, position));
                }
                var guard = At(Vector2.zero);
                Vector2 reported = Vector2.zero;
                float newest = -1f;
                for (float now = 0f; now < 30f; now += Dt)
                {
                    foreach (var a in arrivals) if (a.at <= now && a.sent > newest) { newest = a.sent; reported = a.position; }
                    Assert.IsTrue(guard.Step(reported, RunSpeed, Dt), $"refused at t={now:0.00}, seed {seed}, lead limit {MovementGuard.MaxLead}");
                }
            }
        }

        [Test]
        public void LeaningThenTwoDashes_IsAccepted()
        {
            var guard = At(Vector2.zero);
            Vector2 p = Vector2.zero;
            for (int i = 0; i < 100; i++) Assert.IsTrue(guard.Step(new Vector2(0f, i % 2 == 0 ? 0.8f : -0.8f), RunSpeed, Dt));
            for (float t = 0f; t < 6f; t += Dt)
            {
                bool dashing = (t >= 1f && t < 1f + DashSeconds) || (t >= 3.5f && t < 3.5f + DashSeconds);
                p.x += (dashing ? DashSpeed : RunSpeed) * Dt;
                Assert.IsTrue(guard.Step(p, RunSpeed, Dt), $"refused at t={t:0.00}");
            }
        }

        /// <summary>Seen with 60 ms of delay: 5 u away from its spawn when its first position came, 1.9 s after joining.</summary>
        [Test]
        public void PlayerWalkingAwayBeforeItsFirstPositionComes_HasArrived()
        {
            var spawn = new Vector2(-25.08f, 2.63f);
            var seen = new Vector2(-21.15f, -0.41f);
            Assert.IsTrue(MovementGuard.HasArrived(spawn, seen, 1.5f, RunSpeed, 1.9f));
            Assert.IsFalse(MovementGuard.HasArrived(spawn, seen, 1.5f, RunSpeed, 0.5f), "too far for half a second");
            Assert.IsFalse(MovementGuard.HasArrived(spawn, Vector2.zero, 1.5f, RunSpeed, 2f), "still where it was created");
            Assert.IsFalse(MovementGuard.HasArrived(spawn, seen, 1.5f, 0f, 0f), "not back after a refused move");
        }

        [Test]
        public void MoreDashesThanAllowed_AreRefused()
        {
            var guard = At(Vector2.zero);
            float x = 0f;
            for (float t = 0f; t < 6f; t += Dt)
            {
                x += (t % 1f < DashSeconds ? DashSpeed : RunSpeed) * Dt;
                if (guard.Step(new Vector2(x, 0f), RunSpeed, Dt)) continue;
                Assert.Greater(t, 2f, "the two dashes of the round are legal");
                return;
            }
            Assert.Fail("six dashes in a row were accepted");
        }

        /// <summary>A small speed-up passed forever with the former 15 % margin.</summary>
        [Test]
        public void SlightSpeedHack_IsRefusedOnALongRun()
        {
            var guard = At(Vector2.zero);
            float x = 0f;
            for (float t = 0f; t < 20f; t += Dt)
            {
                x += RunSpeed * 1.12f * Dt;
                if (!guard.Step(new Vector2(x, 0f), RunSpeed, Dt)) return;
            }
            Assert.Fail("x1.12 speed was never refused");
        }

        /// <summary>Runs of 1.6 to 2.4 s with stops in between, seen by the server through a bad network.</summary>
        private static float ShortRunsRefusedAt(float factor, int seed, float seconds, float jitter, float loss, float freeze, out float peak)
        {
            const float step = 0.02f, delay = 0.04f;
            var random = new System.Random(seed);
            double Next() => random.NextDouble();
            var guard = At(Vector2.zero);
            var arrivals = new System.Collections.Generic.Queue<(float at, Vector2 position)>();
            Vector2 position = Vector2.zero, reported = Vector2.zero, direction = Vector2.right;
            float phaseEnd = 0f, nextDash = 5f, dash = 0f, lastAt = 0f, nextFreeze = 7f;
            bool running = false;
            peak = 0f;
            for (float now = 0f; now < seconds; now += step)
            {
                if (now >= phaseEnd)
                {
                    running = !running;
                    phaseEnd = now + (running ? 1.6f + (float)Next() * 0.8f : 0.8f + (float)Next() * 0.8f);
                    double angle = Next() * System.Math.PI * 2d;
                    direction = new Vector2((float)System.Math.Cos(angle), (float)System.Math.Sin(angle));
                }
                if (now % 30f < step) guard.GrantDashes(2f * DashSpeed * (DashSeconds + 0.02f));
                if (now >= nextDash) { dash = DashSeconds; nextDash = now + 15f; }
                position += direction * ((dash > 0f ? DashSpeed : running ? RunSpeed * factor : 0f) * step);
                dash -= step;
                if (Next() >= loss)
                {
                    float at = now + delay + (float)Next() * jitter;
                    if (freeze > 0f && now >= nextFreeze) { lastAt = now + freeze; nextFreeze = now + 7f; }
                    lastAt = Mathf.Max(lastAt, at);
                    arrivals.Enqueue((lastAt, position));
                }
                while (arrivals.Count > 0 && arrivals.Peek().at <= now) reported = arrivals.Dequeue().position;
                if (!guard.Step(reported, RunSpeed, step)) return now;
                peak = guard.PeakBurst;
            }
            return -1f;
        }

        [Test]
        public void ShortRuns_ThirtyPercentTooFast_AreRefused()
        {
            for (int seed = 0; seed < 50; seed++)
                Assert.Greater(ShortRunsRefusedAt(1.3f, seed, 60f, 0.04f, 0.02f, 0f, out _), 0f, $"seed {seed} was never refused in a minute");
        }

        [Test]
        public void RefusedShortRun_GoesBackMoreThanAMetre()
        {
            var guard = At(Vector2.zero);
            float x = 0f, direction = 1f;
            for (int i = 0; i < 3000; i++)
            {
                if (i % 100 == 0) direction = -direction;
                x += direction * RunSpeed * 1.3f * 0.02f;
                if (guard.Step(new Vector2(x, 0f), RunSpeed, 0.02f)) continue;
                Assert.Greater(Mathf.Abs(guard.LastValid.x - x), 1f);
                return;
            }
            Assert.Fail("never refused");
        }

        [TestCase(0f, 0f, 0f)]
        [TestCase(0.04f, 0.02f, 0f)]
        [TestCase(0.1f, 0.05f, 0.3f)]
        [TestCase(0.15f, 0.1f, 0.4f)]
        public void ShortHonestRuns_OverABadNetwork_AreAccepted(float jitter, float loss, float freeze)
        {
            for (int seed = 0; seed < 100; seed++)
                Assert.Less(ShortRunsRefusedAt(1f, seed, 300f, jitter, loss, freeze, out float peak), 0f, $"seed {seed}, median speed {peak:0.00}");
        }

        /// <summary>
        /// Seen in a 5v5: a bot that runs little and dashes twice in each round was moved back, because the dashes of two
        /// rounds were most of its last nine measures.
        /// </summary>
        [Test]
        public void FewRuns_WithTwoDashesInEachRound_AreAccepted()
        {
            const float step = 0.02f;
            for (int seed = 0; seed < 300; seed++)
            {
                var random = new System.Random(seed);
                var guard = At(Vector2.zero);
                Vector2 position = Vector2.zero;
                for (int round = 0; round < 6; round++)
                {
                    guard.Reset(position);
                    guard.GrantDashes(2f * DashSpeed * (DashSeconds + 0.02f));
                    float firstRun = 5f + (float)random.NextDouble() * 5f, secondRun = firstRun + 6f + (float)random.NextDouble() * 5f;
                    for (float t = 0f; t < 30f; t += step)
                    {
                        float since = t >= secondRun ? t - secondRun : t - firstRun;
                        bool running = since >= 0f && since < 2f, dashing = since >= 1f && since < 1f + DashSeconds;
                        position.x += (dashing ? DashSpeed : running ? RunSpeed : 0f) * step;
                        Assert.IsTrue(guard.Step(position, RunSpeed, step), $"seed {seed}, round {round}, t={t:0.00}, median speed {guard.PeakBurst:0.00}");
                    }
                }
            }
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
