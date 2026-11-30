using System;
using NUnit.Framework;
using Breachline.Balance;
using Breachline.Cards;
using Breachline.Combat;

namespace Breachline.Tests
{
    public class BalanceTests
    {
        [Test]
        public void Weapons_TTK_WithinHealthyTacticalBounds()
        {
            var target = new CombatantBuild
            {
                Label = "StandardTarget",
                Weapon = WeaponCatalog.GetByIndex(0),
                Modifiers = PlayerModifiers.Default
            };

            foreach (var weapon in WeaponCatalog.All)
            {
                var attacker = new CombatantBuild
                {
                    Label = weapon.Name,
                    Weapon = weapon,
                    Modifiers = PlayerModifiers.Default
                };

                var metrics = BalanceSimulator.ComputeMetrics(attacker, target);
                Assert.IsFalse(float.IsNaN(metrics.TimeToKillSeconds), $"{weapon.Name} TTK is NaN");
                Assert.Greater(metrics.TimeToKillSeconds, 0.10f, $"{weapon.Name} TTK invalid");
                Assert.Less(metrics.TimeToKillSeconds, 10.0f, $"{weapon.Name} TTK invalid");
            }
        }

        [Test]
        public void Weapons_MatchupMatrix_LogsMetaAndOutliers()
        {
            var outliers = BalanceSimulator.EvaluateWeaponWinrates(out var winrates);
            foreach (var kvp in winrates)
            {
                TestContext.WriteLine($"{kvp.Key}: {(kvp.Value * 100f):0.0}% avg winrate");
            }
            foreach (var o in outliers)
            {
                TestContext.WriteLine($"[META/OUTLIER] {o.Subject}: {o.Reason} ({o.Value * 100f:0.0}%)");
            }

            Assert.AreEqual(WeaponCatalog.All.Count, winrates.Count);
        }

        [Test]
        public void OverclockCards_SingleCardPowerBudgetIsBounded()
        {
            var baseline = new CombatantBuild
            {
                Label = "Baseline",
                Weapon = WeaponCatalog.GetByIndex(0),
                Modifiers = PlayerModifiers.Default
            };

            foreach (var card in OverclockCardCatalog.All)
            {
                var modded = new CombatantBuild
                {
                    Label = card.Title,
                    Weapon = WeaponCatalog.GetByIndex(0),
                    Modifiers = OverclockCardCatalog.ApplyCard(PlayerModifiers.Default, card)
                };

                var res = BalanceSimulator.SimulateDuel(modded, baseline, 300, card.Id.GetHashCode());
                TestContext.WriteLine($"Card {card.Title}: {(res.WinRateA * 100f):0.0}% vs baseline");

                Assert.LessOrEqual(res.WinRateA, 0.85f, $"Card {card.Title} is overwhelmingly broken.");
                Assert.GreaterOrEqual(res.WinRateA, 0.40f, $"Card {card.Title} is too weak / actively harmful.");
            }
        }

        [Test]
        public void ModifierStacking_Fuzz200RandomBuilds_NeverProducesNaNOrInvalidBounds()
        {
            var rng = new Random(2026);
            for (int i = 0; i < 200; i++)
            {
                var mods = PlayerModifiers.Default;
                for (int stack = 0; stack < 5; stack++)
                {
                    var card = OverclockCardCatalog.All[rng.Next(OverclockCardCatalog.All.Count)];
                    mods = OverclockCardCatalog.ApplyCard(mods, card);
                }

                Assert.IsFalse(float.IsNaN(mods.MoveSpeedMultiplier));
                Assert.IsFalse(float.IsNaN(mods.DamageMultiplier));
                Assert.IsFalse(float.IsNaN(mods.FireRateMultiplier));
                Assert.GreaterOrEqual(mods.MoveSpeedMultiplier, 0.4f);
                Assert.GreaterOrEqual(mods.DamageMultiplier, 0.25f);
                Assert.GreaterOrEqual(mods.FireRateMultiplier, 0.25f);
                Assert.GreaterOrEqual(mods.ExtraRicochets, 0);
            }
        }
    }
}
