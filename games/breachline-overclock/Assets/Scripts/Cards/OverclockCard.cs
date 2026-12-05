using System;
using System.Collections.Generic;
using UnityEngine;

namespace Breachline.Cards
{
    public enum CardRarity
    {
        Common,
        Rare,
        Epic
    }

    [Serializable]
    public struct PlayerModifiers
    {
        public float MoveSpeedMultiplier;
        public float DamageMultiplier;
        public float FireRateMultiplier;
        public int MaxHealthBonus;
        public int ExtraRicochets;
        public float DashCooldownMultiplier;
        public float VisionAngleBonus;

        public static PlayerModifiers Default => new PlayerModifiers
        {
            MoveSpeedMultiplier = 1f,
            DamageMultiplier = 1f,
            FireRateMultiplier = 1f,
            MaxHealthBonus = 0,
            ExtraRicochets = 0,
            DashCooldownMultiplier = 1f,
            VisionAngleBonus = 0f
        };
    }

    [Serializable]
    public class OverclockCardData
    {
        public string Id;
        public string Title;
        public string Description;
        public CardRarity Rarity;
        public float MoveSpeedDelta;
        public float DamageDelta;
        public float FireRateDelta;
        public int MaxHealthDelta;
        public int ExtraRicochetsDelta;
        public float DashCooldownScale = 1f;
        public float VisionAngleDelta;
    }

    [CreateAssetMenu(fileName = "OverclockCard", menuName = "Breachline/Overclock Card")]
    public class OverclockCard : ScriptableObject
    {
        public OverclockCardData Data = new OverclockCardData();
    }

    public static class OverclockCardCatalog
    {
        private static readonly List<OverclockCardData> Cards = new List<OverclockCardData>
        {
            new OverclockCardData
            {
                Id = "ricochet_rounds",
                Title = "Ricochet Rounds",
                Description = "Les balles rebondissent 1 fois de plus sur les murs.",
                Rarity = CardRarity.Rare,
                ExtraRicochetsDelta = 1
            },
            new OverclockCardData
            {
                Id = "hollow_point",
                Title = "Hollow Point",
                Description = "+15 % de dégâts de l'arme.",
                Rarity = CardRarity.Common,
                DamageDelta = 0.15f
            },
            new OverclockCardData
            {
                Id = "thermal_optics",
                Title = "Thermal Optics",
                Description = "+25° d'angle de vision.",
                Rarity = CardRarity.Common,
                VisionAngleDelta = 25f
            },
            new OverclockCardData
            {
                Id = "adrenaline_rush",
                Title = "Adrenaline Rush",
                Description = "+20 % de vitesse de déplacement.",
                Rarity = CardRarity.Common,
                MoveSpeedDelta = 0.20f
            },
            new OverclockCardData
            {
                Id = "kevlar_plating",
                Title = "Kevlar Plating",
                Description = "+18 PV max.",
                Rarity = CardRarity.Common,
                MaxHealthDelta = 18
            },
            new OverclockCardData
            {
                Id = "rapid_receiver",
                Title = "Rapid Receiver",
                Description = "+18 % de cadence de tir.",
                Rarity = CardRarity.Rare,
                FireRateDelta = 0.18f
            },
            new OverclockCardData
            {
                Id = "blink_dash",
                Title = "Blink Dash",
                Description = "-35 % de recharge du dash.",
                Rarity = CardRarity.Rare,
                DashCooldownScale = 0.65f
            },
            new OverclockCardData
            {
                Id = "glass_cannon",
                Title = "Glass Cannon",
                Description = "+50 % de dégâts, -25 PV max.",
                Rarity = CardRarity.Epic,
                DamageDelta = 0.50f,
                MaxHealthDelta = -25
            }
        };

        public static IReadOnlyList<OverclockCardData> All => Cards;

        public static OverclockCardData GetById(string id)
        {
            for (int i = 0; i < Cards.Count; i++)
            {
                if (Cards[i].Id == id) return Cards[i];
            }
            return null;
        }

        public static List<OverclockCardData> PickRandomOptions(int count, System.Random rng = null)
        {
            rng ??= new System.Random();
            var pool = new List<OverclockCardData>(Cards);
            var picked = new List<OverclockCardData>();
            int take = Math.Min(count, pool.Count);

            for (int i = 0; i < take; i++)
            {
                int idx = rng.Next(pool.Count);
                picked.Add(pool[idx]);
                pool.RemoveAt(idx);
            }

            return picked;
        }

        public static PlayerModifiers ApplyCard(PlayerModifiers current, OverclockCardData card)
        {
            if (card == null) return current;

            current.MoveSpeedMultiplier = Mathf.Max(0.4f, current.MoveSpeedMultiplier + card.MoveSpeedDelta);
            current.DamageMultiplier = Mathf.Max(0.25f, current.DamageMultiplier + card.DamageDelta);
            current.FireRateMultiplier = Mathf.Max(0.25f, current.FireRateMultiplier + card.FireRateDelta);
            current.MaxHealthBonus += card.MaxHealthDelta;
            current.ExtraRicochets = Mathf.Max(0, current.ExtraRicochets + card.ExtraRicochetsDelta);
            current.DashCooldownMultiplier = Mathf.Max(0.2f, current.DashCooldownMultiplier * (card.DashCooldownScale > 0f ? card.DashCooldownScale : 1f));
            current.VisionAngleBonus = Mathf.Clamp(current.VisionAngleBonus + card.VisionAngleDelta, 0f, 180f);
            return current;
        }
    }
}
