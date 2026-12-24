using Breachline.Combat;
using Breachline.Player;
using NUnit.Framework;
using UnityEngine;

namespace Breachline.Tests
{
    public class BotLevelsTests
    {
        private static readonly BotLevel[] All = { BotLevel.Easy, BotLevel.Normal, BotLevel.Hard, BotLevel.Expert };

        [Test]
        public void EachLevelPlaysBetterThanTheOneBelow()
        {
            for (int i = 1; i < All.Length; i++)
            {
                BotProfile low = BotLevels.Get(All[i - 1]), high = BotLevels.Get(All[i]);
                Assert.Less(high.ReactionMax, low.ReactionMax, "reaction");
                Assert.Less(high.AimError, low.AimError, "aim");
                Assert.Greater(high.TurnSpeed, low.TurnSpeed, "turn speed");
                Assert.Greater(high.Lead, low.Lead, "anticipation");
                Assert.Greater(high.BulletDodge, low.BulletDodge, "bullets");
                Assert.Greater(high.DashWhenHit, low.DashWhenHit, "dodge");
                Assert.Greater(high.Cover, low.Cover, "cover");
                Assert.Greater(high.Memory, low.Memory, "memory");
                Assert.Greater(high.SmartBuy, low.SmartBuy, "shop");
                Assert.Less(high.ExecuteSpread, low.ExecuteSpread, "team play");
            }
        }

        [Test]
        public void EvenTheBestBotStaysHuman()
        {
            foreach (BotLevel level in All)
            {
                BotProfile p = BotLevels.Get(level);
                Assert.GreaterOrEqual(p.ReactionMin, 0.15f);
                Assert.Greater(p.ReactionMax, p.ReactionMin);
                Assert.Greater(p.AimError * p.SettledError, 0.3f, "never a perfect aim");
                Assert.LessOrEqual(p.Lead, 1f);
            }
        }

        [TestCase("facile", BotLevel.Easy)]
        [TestCase(" Normal ", BotLevel.Normal)]
        [TestCase("DIFFICILE", BotLevel.Hard)]
        [TestCase("expert", BotLevel.Expert)]
        [TestCase("hard", BotLevel.Hard)]
        [TestCase("0", BotLevel.Easy)]
        public void LevelNamesAreRead(string text, BotLevel expected)
        {
            Assert.IsTrue(BotLevels.TryParse(text, out BotLevel level));
            Assert.AreEqual(expected, level);
        }

        [Test]
        public void UnknownLevelIsNormal()
        {
            Assert.IsFalse(BotLevels.TryParse("impossible", out BotLevel level));
            Assert.AreEqual(BotLevel.Normal, level);
            Assert.IsFalse(BotLevels.TryParse(null, out _));
        }

        [Test]
        public void CommandLineGivesOneLevelOrOnePerTeam()
        {
            Assert.AreEqual(BotLevel.Hard, BotLevels.ForTeam(0, "difficile"));
            Assert.AreEqual(BotLevel.Hard, BotLevels.ForTeam(1, "difficile"));
            Assert.AreEqual(BotLevel.Expert, BotLevels.ForTeam(0, "expert:facile"));
            Assert.AreEqual(BotLevel.Easy, BotLevels.ForTeam(1, "expert:facile"));
            Assert.AreEqual(BotLevel.Expert, BotLevels.ForTeam(-1, "expert:facile"), "no team yet");
        }

        [Test]
        public void AimingAtTheLeadPoint_HitsARunningPlayer()
        {
            Vector2 shooter = Vector2.zero, target = new Vector2(8f, 0f), run = new Vector2(0f, 4f);
            const float bullet = 19f, delay = 0.18f;
            Vector2 aim = BotLevels.LeadPoint(shooter, target, run, bullet, delay, 1f);
            Vector2 there = target + run * (delay + aim.magnitude / bullet);
            Assert.Less(Vector2.Distance(aim, there), 0.05f);
            Assert.Greater(Vector2.Distance(target, there), 1.5f, "aiming at the player itself misses by far");
            Assert.AreEqual(target, BotLevels.LeadPoint(shooter, target, Vector2.zero, bullet, delay, 1f));
        }

        [Test]
        public void DodgesOnlyBulletsThatWouldHit_AndAwayFromThem()
        {
            var flight = new Vector2(19f, 0f);
            Assert.AreEqual(Vector2.up, BotLevels.DodgeSide(new Vector2(5f, 0.2f), Vector2.zero, flight));
            Assert.AreEqual(Vector2.down, BotLevels.DodgeSide(new Vector2(5f, -0.2f), Vector2.zero, flight));
            Assert.AreEqual(Vector2.zero, BotLevels.DodgeSide(new Vector2(5f, 2f), Vector2.zero, flight), "misses");
            Assert.AreEqual(Vector2.zero, BotLevels.DodgeSide(new Vector2(-5f, 0f), Vector2.zero, flight), "going away");
        }

        [Test]
        public void SmartKit_NeverCostsMoreThanTheCredits()
        {
            for (int credits = 0; credits <= 9000; credits += 50)
            {
                int cost = 0;
                foreach (int item in BotLevels.SmartKit(credits, false, false, false))
                    cost += GearCatalog.IsGear(item) ? GearCatalog.Prices[(int)GearCatalog.KindOf(item)]
                        : UtilityCatalog.IsUtility(item) ? UtilityCatalog.Prices[(int)UtilityCatalog.KindOf(item)]
                        : WeaponCatalog.All[item].Price;
                Assert.LessOrEqual(cost, credits);
            }
        }

        [Test]
        public void SmartKit_BuysARifleAndArmor_OrSaves()
        {
            var rich = BotLevels.SmartKit(4000, false, false, false);
            Assert.AreEqual(WeaponCategory.Fusil, WeaponCatalog.All[rich[0]].Category);
            Assert.Contains(GearCatalog.ShopBase + (int)Gear.Armor, rich);
            Assert.AreEqual(1, BotLevels.SmartKit(1200, false, false, false).Count, "a pistol, and the rest is saved");
            Assert.IsEmpty(BotLevels.SmartKit(1200, false, true, false));
        }

        /// <summary>What the best bot does in a fight, at full speed: side steps in every direction and both dashes.</summary>
        [Test]
        public void Defenders_AreSpreadOverBothSites()
        {
            for (int team = 1; team <= 5; team++)
                for (int round = 1; round <= 9; round++)
                {
                    int first = 0;
                    for (int rank = 0; rank < team; rank++) if (BotLevels.DefendedSite(rank, round, 2) == 0) first++;
                    Assert.LessOrEqual(Mathf.Abs(2 * first - team), 1, $"team of {team}, round {round}: {first} on the first site");
                }
        }

        [Test]
        public void ALoneDefender_IsNotAlwaysOnTheAttackedSite_NorAlwaysOnTheOther()
        {
            int guessed = 0;
            for (int round = 1; round <= 8; round++)
                if (BotLevels.DefendedSite(0, round, 2) == Mathf.Abs(round * 7919 + 13) % 977 % 2) guessed++;
            Assert.AreEqual(4, guessed);
        }

        [Test]
        public void Defenders_StandBehindTheirSite_OnTheirOwnSide()
        {
            Assert.AreEqual(-BotLevels.DefenderDepth, BotLevels.DefenderPost(0, Vector2.zero).x);
            Assert.AreEqual(BotLevels.DefenderDepth, BotLevels.DefenderPost(1, Vector2.zero).x);
            Assert.AreEqual(1f, BotLevels.DefenderPost(1, Vector2.up).y);
        }

        [TestCase(0f, 5f, -22.8f, 5f)]
        [TestCase(0f, 30f, -22.8f, 9.2f)]
        [TestCase(-25f, 0f, -25f, 0f)]
        public void DuringTheBuyPhase_BotsWaitAtTheEdgeOfTheirCamp(float x, float y, float exitX, float exitY)
        {
            var camp = new Bounds(new Vector3(-26f, 0f), new Vector3(8f, 20f));
            Vector2 exit = BotLevels.CampExit(camp, new Vector2(x, y));
            Assert.AreEqual(exitX, exit.x, 1e-4f);
            Assert.AreEqual(exitY, exit.y, 1e-4f);
        }

        [Test]
        public void FightingLikeAnExpert_IsNeverRefusedByTheServer()
        {
            const float speed = 4.5f, dashSpeed = 11f, dt = 1f / 30f;
            for (int seed = 0; seed < 40; seed++)
            {
                var random = new System.Random(seed);
                var guard = new MovementGuard();
                Vector2 pos = Vector2.zero, dir = Vector2.up;
                guard.Reset(pos);
                guard.GrantDashes(2f * dashSpeed * 0.2f);
                float dash = 0f, nextDash = 1f;
                int dashes = 2;
                for (int i = 0; i < 600; i++)
                {
                    if (random.NextDouble() < 0.1) dir = Quaternion.Euler(0f, 0f, random.Next(360)) * Vector2.up;
                    nextDash -= dt;
                    if (dashes > 0 && nextDash <= 0f && random.NextDouble() < 0.05) { dashes--; dash = 0.18f; nextDash = 2.5f; }
                    pos += dir * ((dash > 0f ? dashSpeed : speed) * dt);
                    dash -= dt;
                    Assert.IsTrue(guard.Step(pos, speed, dt), $"seed {seed}, step {i}");
                }
            }
        }
    }
}
