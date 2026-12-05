using System;
using System.Collections.Generic;
using System.Text;
using Breachline.Cards;
using Breachline.Combat;
using UnityEngine;

namespace Breachline.Balance
{
    public struct CombatantBuild
    {
        public string Label;
        public WeaponStats Weapon;
        public PlayerModifiers Modifiers;
    }

    public struct BalanceMetrics
    {
        public float EffectiveHp;
        public float BurstDamage;
        public float SustainedDps;
        public float TimeToKillSeconds;
    }

    public struct MatchupResult
    {
        public string BuildA;
        public string BuildB;
        public float WinRateA;
        public float AvgTtkA;
        public float AvgTtkB;
    }

    public struct BalanceOutlier
    {
        public string Subject;
        public string Reason;
        public float Value;
    }

    /// <summary>
    /// Deterministic + Monte-Carlo balance simulator inspired by MOBA/LoL balance pipelines:
    /// computes EHP, Sustained DPS, TTK, pairwise winrates, and flags OP/UP outliers.
    /// </summary>
    public static class BalanceSimulator
    {
        public const int BaseHealth = 100; // v0.13 : balles plus létales (sniper + pistolet = mort)

        public static BalanceMetrics ComputeMetrics(CombatantBuild attacker, CombatantBuild defender, float hitAccuracy = 0.78f)
        {
            float ehp = Mathf.Max(25, BaseHealth + defender.Modifiers.MaxHealthBonus);
            float dmgPerPellet = attacker.Weapon.DamagePerPellet * attacker.Modifiers.DamageMultiplier;
            float pellets = Mathf.Max(1, attacker.Weapon.Pellets);
            float fireRate = Mathf.Max(0.25f, attacker.Weapon.FireRate * attacker.Modifiers.FireRateMultiplier);

            // Shotgun spread reduces effective multi-pellet hit rate at mid-range
            float spreadPenalty = attacker.Weapon.SpreadDegrees > 5f ? 0.68f : 1.0f;
            float ricochetBonus = 1f + Mathf.Min(0.25f, (attacker.Modifiers.ExtraRicochets + attacker.Weapon.BonusRicochets) * 0.10f);

            float expectedShotDmg = dmgPerPellet * pellets * spreadPenalty * hitAccuracy * ricochetBonus;
            float sustainedDps = expectedShotDmg * fireRate;
            float ttk = sustainedDps > 0.01f ? ehp / sustainedDps : 999f;

            return new BalanceMetrics
            {
                EffectiveHp = ehp,
                BurstDamage = dmgPerPellet * pellets,
                SustainedDps = sustainedDps,
                TimeToKillSeconds = ttk
            };
        }

        public static MatchupResult SimulateDuel(CombatantBuild a, CombatantBuild b, int iterations = 400, int seed = 1337)
        {
            var rng = new System.Random(seed);
            int winsA = 0;
            float totalTtkA = 0f;
            float totalTtkB = 0f;

            float ehpA = Mathf.Max(25, BaseHealth + a.Modifiers.MaxHealthBonus);
            float ehpB = Mathf.Max(25, BaseHealth + b.Modifiers.MaxHealthBonus);

            for (int i = 0; i < iterations; i++)
            {
                float hpA = ehpA;
                float hpB = ehpB;
                float nextShotA = 0f;
                float nextShotB = 0f;
                float t = 0f;
                const float dt = 0.05f;

                float intervalA = 1f / Mathf.Max(0.25f, a.Weapon.FireRate * a.Modifiers.FireRateMultiplier);
                float intervalB = 1f / Mathf.Max(0.25f, b.Weapon.FireRate * b.Modifiers.FireRateMultiplier);

                // Mobility & vision slightly improve dodge/first-strike odds
                float dodgeA = Mathf.Clamp((a.Modifiers.MoveSpeedMultiplier - 1f) * 0.25f + (1f - a.Modifiers.DashCooldownMultiplier) * 0.12f, 0f, 0.30f);
                float dodgeB = Mathf.Clamp((b.Modifiers.MoveSpeedMultiplier - 1f) * 0.25f + (1f - b.Modifiers.DashCooldownMultiplier) * 0.12f, 0f, 0.30f);

                if (a.Modifiers.VisionAngleBonus > b.Modifiers.VisionAngleBonus) nextShotB += 0.12f;
                else if (b.Modifiers.VisionAngleBonus > a.Modifiers.VisionAngleBonus) nextShotA += 0.12f;

                while (hpA > 0f && hpB > 0f && t < 20f)
                {
                    if (t >= nextShotA)
                    {
                        nextShotA += intervalA;
                        hpB -= RollShotDamage(a, dodgeB, rng);
                    }
                    if (t >= nextShotB)
                    {
                        nextShotB += intervalB;
                        hpA -= RollShotDamage(b, dodgeA, rng);
                    }
                    t += dt;
                }

                if (hpB <= 0f && hpA > 0f)
                {
                    winsA++;
                    totalTtkA += t;
                }
                else if (hpA <= 0f && hpB > 0f)
                {
                    totalTtkB += t;
                }
                else if (hpA >= hpB)
                {
                    winsA++;
                    totalTtkA += t;
                }
            }

            int winsB = iterations - winsA;
            return new MatchupResult
            {
                BuildA = a.Label,
                BuildB = b.Label,
                WinRateA = (float)winsA / iterations,
                AvgTtkA = winsA > 0 ? totalTtkA / winsA : 0f,
                AvgTtkB = winsB > 0 ? totalTtkB / winsB : 0f
            };
        }

        private static float RollShotDamage(CombatantBuild shooter, float targetDodge, System.Random rng)
        {
            float dmg = 0f;
            float baseHitChance = Mathf.Clamp(0.80f - targetDodge, 0.35f, 0.95f);
            if (shooter.Weapon.SpreadDegrees > 5f) baseHitChance *= 0.72f;

            float perPellet = shooter.Weapon.DamagePerPellet * shooter.Modifiers.DamageMultiplier;
            for (int p = 0; p < shooter.Weapon.Pellets; p++)
            {
                if (rng.NextDouble() <= baseHitChance)
                {
                    dmg += perPellet;
                }
            }

            int totalRicochets = shooter.Modifiers.ExtraRicochets + shooter.Weapon.BonusRicochets;
            if (totalRicochets > 0 && rng.NextDouble() <= 0.18 * totalRicochets)
            {
                dmg += perPellet * 0.75f;
            }

            return dmg;
        }

        public static List<BalanceOutlier> EvaluateWeaponWinrates(out Dictionary<string, float> avgWinrates)
        {
            avgWinrates = new Dictionary<string, float>();
            var outliers = new List<BalanceOutlier>();

            var builds = new List<CombatantBuild>();
            foreach (var w in WeaponCatalog.All)
            {
                builds.Add(new CombatantBuild { Label = w.Name, Weapon = w, Modifiers = PlayerModifiers.Default });
            }

            for (int i = 0; i < builds.Count; i++)
            {
                float sum = 0f;
                int count = 0;
                for (int j = 0; j < builds.Count; j++)
                {
                    if (i == j) continue;
                    var res = SimulateDuel(builds[i], builds[j], 500, 100 + i * 17 + j);
                    sum += res.WinRateA;
                    count++;
                }
                float wr = sum / Mathf.Max(1, count);
                avgWinrates[builds[i].Label] = wr;

                if (wr > 0.58f)
                    outliers.Add(new BalanceOutlier { Subject = builds[i].Label, Reason = "OP (Winrate > 58%)", Value = wr });
                else if (wr < 0.42f)
                    outliers.Add(new BalanceOutlier { Subject = builds[i].Label, Reason = "UP (Winrate < 42%)", Value = wr });
            }

            return outliers;
        }

        public static string GenerateMarkdownReport()
        {
            var sb = new StringBuilder();
            sb.AppendLine("# Breachline: Overclock — Rapport d'Équilibrage");
            sb.AppendLine();
            sb.AppendLine("## 1. Matrice des Armes (vs Opérateur 100 HP)");
            sb.AppendLine("| Arme | Burst | DPS Effectif | TTK Théorique | Winrate Moyen |");
            sb.AppendLine("| --- | :---: | :---: | :---: | :---: |");

            var outliers = EvaluateWeaponWinrates(out var winrates);
            var dummyTarget = new CombatantBuild { Label = "Target", Weapon = WeaponCatalog.GetByIndex(0), Modifiers = PlayerModifiers.Default };

            foreach (var w in WeaponCatalog.All)
            {
                var b = new CombatantBuild { Label = w.Name, Weapon = w, Modifiers = PlayerModifiers.Default };
                var m = ComputeMetrics(b, dummyTarget);
                float wr = winrates.TryGetValue(w.Name, out var v) ? v * 100f : 50f;
                sb.AppendLine($"| **{w.Name}** | {m.BurstDamage:0.#} | {m.SustainedDps:0.0} | {m.TimeToKillSeconds:0.00}s | {wr:0.0}% |");
            }

            sb.AppendLine();
            sb.AppendLine("## 2. Impact Individuel des Cartes Overclock (sur VX-4 Carbine)");
            sb.AppendLine("| Carte | Rareté | Winrate vs Sans Carte | Statut |");
            sb.AppendLine("| --- | :---: | :---: | --- |");

            var baseline = new CombatantBuild { Label = "Baseline", Weapon = WeaponCatalog.GetByIndex(0), Modifiers = PlayerModifiers.Default };
            foreach (var card in OverclockCardCatalog.All)
            {
                var modded = new CombatantBuild
                {
                    Label = card.Title,
                    Weapon = WeaponCatalog.GetByIndex(0),
                    Modifiers = OverclockCardCatalog.ApplyCard(PlayerModifiers.Default, card)
                };
                var res = SimulateDuel(modded, baseline, 400, card.Id.GetHashCode());
                string status = res.WinRateA > 0.78f ? "⚠️ Trop fort" : (res.WinRateA < 0.45f ? "⚠️ Trop faible" : "✅ Sain");
                sb.AppendLine($"| **{card.Title}** | {card.Rarity} | {res.WinRateA * 100f:0.0}% | {status} |");
            }

            sb.AppendLine();
            sb.AppendLine("## 3. Anomalies Détectées");
            if (outliers.Count == 0)
            {
                sb.AppendLine("- Aucune anomalie critique sur les armes de base (tous les winrates dans `[42%, 58%]`).");
            }
            else
            {
                foreach (var o in outliers)
                {
                    sb.AppendLine($"- **{o.Subject}** : {o.Reason} ({o.Value * 100f:0.0}%)");
                }
            }

            return sb.ToString();
        }
    }
}
