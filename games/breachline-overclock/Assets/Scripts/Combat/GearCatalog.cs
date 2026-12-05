using UnityEngine;

namespace Breachline.Combat
{
    /// <summary>Équipement achetable : armure et accessoires d'arme (perdus à la mort).</summary>
    public enum Gear { Armor = 0, Scope2 = 1, Scope4 = 2, Silencer = 3, Grip = 4, ExtMag = 5, FastMag = 6 }

    /// <summary>
    /// Armure (−20 % de dégâts au corps) et accessoires montés sur l'arme principale
    /// (ou sur le pistolet si on n'a pas de principale). Un accessoire par emplacement : optique, bouche, poignée, chargeur.
    /// </summary>
    public static class GearCatalog
    {
        public const int Count = 7;
        /// <summary>Index boutique : ShopBase + Gear.</summary>
        public const int ShopBase = 2000;
        public const float ArmorFactor = 0.8f;

        public static readonly string[] Names = { "Armure", "Lunette ×2", "Lunette ×4", "Silencieux", "Poignée", "Chargeur étendu", "Chargeur rapide" };
        public static readonly int[] Prices = { 400, 300, 550, 400, 250, 200, 250 };
        /// <summary>Emplacement : -1 = armure (sur le joueur), 0 optique, 1 bouche, 2 poignée, 3 chargeur.</summary>
        public static readonly int[] Slots = { -1, 0, 0, 1, 2, 3, 3 };
        public static readonly string[] SlotNames = { "optique", "bouche", "poignée", "chargeur" };
        public static readonly string[] Descriptions =
        {
            "−20 % dégâts au corps",
            "+4 vue, +5 % tête",
            "précision : +7 vue, +12 % tête",
            "tir 2× moins bruyant, −10 % dég.",
            "−30 % dispersion/recul en mouvement",
            "+50 % chargeur, +15 % recharge",
            "−35 % temps de recharge"
        };

        /// <summary>Compteurs (auto-test).</summary>
        public static int Bought;

        public static bool IsGear(int shopIndex) => shopIndex >= ShopBase && shopIndex < ShopBase + Count;
        public static Gear KindOf(int shopIndex) => (Gear)(shopIndex - ShopBase);
        public static int Bit(Gear g) => 1 << (int)g;

        /// <summary>L'accessoire peut-il être monté sur cette arme ?</summary>
        public static bool Fits(Gear g, WeaponStats w)
        {
            switch (g)
            {
                case Gear.Armor: return true;
                case Gear.Scope4: return w.Category == WeaponCategory.Precision;
                case Gear.Scope2: return w.Category != WeaponCategory.Pompe;
                case Gear.Silencer: return w.Category != WeaponCategory.Pompe && w.Category != WeaponCategory.Lourde;
                default: return true;
            }
        }

        /// <summary>Masque sans les autres accessoires du même emplacement (on remplace).</summary>
        public static int ClearSlot(int mask, Gear g)
        {
            int slot = Slots[(int)g];
            if (slot < 0) return mask;
            for (int i = 0; i < Count; i++) if (Slots[i] == slot) mask &= ~(1 << i);
            return mask;
        }

        /// <summary>Statistiques de l'arme avec ses accessoires.</summary>
        public static WeaponStats Apply(WeaponStats w, int mask)
        {
            if ((mask & ~Bit(Gear.Armor)) == 0) return w;
            if (Has(mask, Gear.Scope2)) { w.VisionRange += 4f; w.VisionAngle *= 0.8f; w.CritChance += 0.05f; }
            if (Has(mask, Gear.Scope4)) { w.VisionRange += 7f; w.VisionAngle *= 0.65f; w.CritChance += 0.12f; }
            if (Has(mask, Gear.Silencer)) { w.DamagePerPellet = Mathf.Max(1, Mathf.RoundToInt(w.DamagePerPellet * 0.9f)); w.Silenced = true; }
            if (Has(mask, Gear.Grip)) { w.MovePenaltyMult *= 0.7f; w.Recoil *= 0.7f; }
            if (Has(mask, Gear.ExtMag)) { w.MagSize = Mathf.CeilToInt(w.MagSize * 1.5f); w.ReloadSeconds *= 1.15f; }
            if (Has(mask, Gear.FastMag)) w.ReloadSeconds *= 0.65f;
            return w;
        }

        public static bool Has(int mask, Gear g) => (mask & Bit(g)) != 0;

        /// <summary>Liste lisible des accessoires montés.</summary>
        public static string Describe(int mask)
        {
            var sb = new System.Text.StringBuilder();
            for (int i = 1; i < Count; i++)
                if ((mask & (1 << i)) != 0) { if (sb.Length > 0) sb.Append(", "); sb.Append(Names[i]); }
            return sb.ToString();
        }
    }
}
