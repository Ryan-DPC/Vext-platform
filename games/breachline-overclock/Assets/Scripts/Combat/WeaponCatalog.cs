using System;
using System.Collections.Generic;

namespace Breachline.Combat
{
    public enum WeaponType
    {
        Carbine = 0,
        Shotgun = 1,
        Railgun = 2,
        Smg = 3,
        Sniper = 4,
        BurstRifle = 5,
        RustyPistol = 6,
        VectorPdw = 7,
        RiotSweeper = 8,
        PulseRepeater = 9,
        HeliosBeam = 10,
        ApexLmg = 11,
        ViperDuals = 12,
        TitanSlug = 13,
        EchoCarbine = 14,
        FlakCannon = 15,
        NeedleDmr = 16,
        BouncerNine = 17,
        ScrapBlunderbuss = 18,
        TrainingBb = 19
    }

    [Serializable]
    public struct WeaponStats
    {
        public WeaponType Type;
        public string Name;
        public int DamagePerPellet;
        public float FireRate;
        public float ProjectileSpeed;
        public int Pellets;
        public float SpreadDegrees;
        public int BonusRicochets;
        // Boutique et vision (remplis par WeaponCatalog)
        public WeaponCategory Category;
        public int Price;
        /// <summary>Portée du cône de vision quand cette arme est en main.</summary>
        public float VisionRange;
        /// <summary>Ouverture du cône de vision (degrés) quand cette arme est en main.</summary>
        public float VisionAngle;
        /// <summary>Coups par chargeur (une pression = un coup, quel que soit le nombre de plombs).</summary>
        public int MagSize;
        /// <summary>Durée du rechargement (s).</summary>
        public float ReloadSeconds;
    }

    public enum WeaponCategory { Pistolet, Pm, Pompe, Fusil, Precision, Lourde }

    public static class WeaponCatalog
    {
        private static readonly List<WeaponStats> Weapons = new List<WeaponStats>
        {
            new WeaponStats { Type = WeaponType.Carbine, Name = "VX-4 Carbine", DamagePerPellet = 24, FireRate = 4.4f, ProjectileSpeed = 26f, Pellets = 1, SpreadDegrees = 1.5f, BonusRicochets = 0 },
            new WeaponStats { Type = WeaponType.Shotgun, Name = "Breacher-12", DamagePerPellet = 16, FireRate = 1.55f, ProjectileSpeed = 22f, Pellets = 5, SpreadDegrees = 18f, BonusRicochets = 0 },
            new WeaponStats { Type = WeaponType.Railgun, Name = "Marksman Rail", DamagePerPellet = 48, FireRate = 1.85f, ProjectileSpeed = 38f, Pellets = 1, SpreadDegrees = 0f, BonusRicochets = 1 },
            new WeaponStats { Type = WeaponType.Smg, Name = "Kestrel-9 SMG", DamagePerPellet = 14, FireRate = 8.5f, ProjectileSpeed = 25f, Pellets = 1, SpreadDegrees = 6.5f, BonusRicochets = 0 },
            new WeaponStats { Type = WeaponType.Sniper, Name = "Valkyrie .50", DamagePerPellet = 85, FireRate = 0.65f, ProjectileSpeed = 46f, Pellets = 1, SpreadDegrees = 0f, BonusRicochets = 1 },
            new WeaponStats { Type = WeaponType.BurstRifle, Name = "Spectre Burst-3", DamagePerPellet = 17, FireRate = 2.2f, ProjectileSpeed = 28f, Pellets = 3, SpreadDegrees = 2.2f, BonusRicochets = 0 },
            new WeaponStats { Type = WeaponType.RustyPistol, Name = "Rusty Sidearm", DamagePerPellet = 15, FireRate = 3.2f, ProjectileSpeed = 20f, Pellets = 1, SpreadDegrees = 3.0f, BonusRicochets = 0 },
            new WeaponStats { Type = WeaponType.VectorPdw, Name = "Vector-X PDW", DamagePerPellet = 11, FireRate = 10.0f, ProjectileSpeed = 24f, Pellets = 1, SpreadDegrees = 7.0f, BonusRicochets = 0 },
            new WeaponStats { Type = WeaponType.RiotSweeper, Name = "Riot Sweeper", DamagePerPellet = 11, FireRate = 2.3f, ProjectileSpeed = 20f, Pellets = 6, SpreadDegrees = 24f, BonusRicochets = 0 },
            new WeaponStats { Type = WeaponType.PulseRepeater, Name = "Pulse Repeater", DamagePerPellet = 22, FireRate = 3.8f, ProjectileSpeed = 29f, Pellets = 1, SpreadDegrees = 1.0f, BonusRicochets = 2 },
            new WeaponStats { Type = WeaponType.HeliosBeam, Name = "Helios Beam", DamagePerPellet = 34, FireRate = 2.6f, ProjectileSpeed = 48f, Pellets = 1, SpreadDegrees = 0f, BonusRicochets = 0 },
            new WeaponStats { Type = WeaponType.ApexLmg, Name = "Apex LMG", DamagePerPellet = 19, FireRate = 6.2f, ProjectileSpeed = 26f, Pellets = 1, SpreadDegrees = 4.5f, BonusRicochets = 0 },
            new WeaponStats { Type = WeaponType.ViperDuals, Name = "Viper Duals", DamagePerPellet = 16, FireRate = 4.5f, ProjectileSpeed = 24f, Pellets = 2, SpreadDegrees = 5.0f, BonusRicochets = 0 },
            new WeaponStats { Type = WeaponType.TitanSlug, Name = "Titan Slug", DamagePerPellet = 62, FireRate = 1.0f, ProjectileSpeed = 30f, Pellets = 1, SpreadDegrees = 1.0f, BonusRicochets = 0 },
            new WeaponStats { Type = WeaponType.EchoCarbine, Name = "Echo Carbine", DamagePerPellet = 21, FireRate = 4.8f, ProjectileSpeed = 27f, Pellets = 1, SpreadDegrees = 0.8f, BonusRicochets = 0 },
            new WeaponStats { Type = WeaponType.FlakCannon, Name = "Flak Cannon", DamagePerPellet = 10, FireRate = 1.1f, ProjectileSpeed = 19f, Pellets = 8, SpreadDegrees = 30f, BonusRicochets = 1 },
            new WeaponStats { Type = WeaponType.NeedleDmr, Name = "Needle DMR", DamagePerPellet = 36, FireRate = 2.4f, ProjectileSpeed = 36f, Pellets = 1, SpreadDegrees = 0.4f, BonusRicochets = 0 },
            new WeaponStats { Type = WeaponType.BouncerNine, Name = "Bouncer-9", DamagePerPellet = 18, FireRate = 3.6f, ProjectileSpeed = 25f, Pellets = 1, SpreadDegrees = 1.5f, BonusRicochets = 3 },
            new WeaponStats { Type = WeaponType.ScrapBlunderbuss, Name = "Scrap Blunderbuss", DamagePerPellet = 8, FireRate = 0.7f, ProjectileSpeed = 16f, Pellets = 9, SpreadDegrees = 36f, BonusRicochets = 0 },
            new WeaponStats { Type = WeaponType.TrainingBb, Name = "Training BB", DamagePerPellet = 8, FireRate = 4.0f, ProjectileSpeed = 18f, Pellets = 1, SpreadDegrees = 2.0f, BonusRicochets = 0 }
        };

        public static IReadOnlyList<WeaponStats> All => Weapons;

        /// <summary>Arme de poing gratuite, toujours en deuxième emplacement.</summary>
        public static int SidearmIndex => IndexOf(WeaponType.RustyPistol);

        /// <summary>Rythme lent : cadence de tir et vitesse des balles réduites pour toutes les armes.</summary>
        public const float FireRateScale = 0.6f;
        public const float ProjectileSpeedScale = 0.75f;

        static WeaponCatalog()
        {
            for (int i = 0; i < Weapons.Count; i++)
            {
                var w = Weapons[i];
                w.FireRate *= FireRateScale;
                w.ProjectileSpeed *= ProjectileSpeedScale;
                var (cat, price) = Shop(w.Type);
                var (range, angle) = Vision(cat, w.Type);
                var (mag, reload) = Magazine(cat, w.Type);
                w.MagSize = mag;
                w.ReloadSeconds = reload;
                w.Category = cat;
                w.Price = price;
                w.VisionRange = range;
                w.VisionAngle = angle;
                Weapons[i] = w;
            }
        }

        public static int IndexOf(WeaponType type)
        {
            for (int i = 0; i < Weapons.Count; i++) if (Weapons[i].Type == type) return i;
            return 0;
        }

        /// <summary>En vente dans la phase d'achat (le pistolet gratuit et l'arme d'entraînement n'y sont pas).</summary>
        public static bool InShop(int index) => index >= 0 && index < Weapons.Count && Weapons[index].Price > 0;

        private static (WeaponCategory, int) Shop(WeaponType t)
        {
            switch (t)
            {
                case WeaponType.RustyPistol: return (WeaponCategory.Pistolet, 0);
                case WeaponType.TrainingBb: return (WeaponCategory.Pistolet, 0);
                case WeaponType.BouncerNine: return (WeaponCategory.Pistolet, 500);
                case WeaponType.ViperDuals: return (WeaponCategory.Pistolet, 800);
                case WeaponType.Smg: return (WeaponCategory.Pm, 1500);
                case WeaponType.VectorPdw: return (WeaponCategory.Pm, 1700);
                case WeaponType.ScrapBlunderbuss: return (WeaponCategory.Pompe, 1000);
                case WeaponType.Shotgun: return (WeaponCategory.Pompe, 1700);
                case WeaponType.RiotSweeper: return (WeaponCategory.Pompe, 1900);
                case WeaponType.FlakCannon: return (WeaponCategory.Pompe, 2100);
                case WeaponType.BurstRifle: return (WeaponCategory.Fusil, 2500);
                case WeaponType.PulseRepeater: return (WeaponCategory.Fusil, 2700);
                case WeaponType.Carbine: return (WeaponCategory.Fusil, 2900);
                case WeaponType.EchoCarbine: return (WeaponCategory.Fusil, 3000);
                case WeaponType.TitanSlug: return (WeaponCategory.Fusil, 2400);
                case WeaponType.NeedleDmr: return (WeaponCategory.Precision, 2600);
                case WeaponType.HeliosBeam: return (WeaponCategory.Precision, 3400);
                case WeaponType.Railgun: return (WeaponCategory.Precision, 3600);
                case WeaponType.Sniper: return (WeaponCategory.Precision, 4700);
                case WeaponType.ApexLmg: return (WeaponCategory.Lourde, 3200);
                default: return (WeaponCategory.Fusil, 2500);
            }
        }

        /// <summary>Chargeur et rechargement : armes lourdes/précises = petit chargeur, long rechargement.</summary>
        private static (int mag, float reload) Magazine(WeaponCategory cat, WeaponType t)
        {
            switch (t)
            {
                case WeaponType.Sniper: return (5, 3.0f);
                case WeaponType.Railgun: return (5, 2.8f);
                case WeaponType.NeedleDmr: return (10, 2.4f);
                case WeaponType.HeliosBeam: return (12, 2.5f);
                case WeaponType.TitanSlug: return (6, 2.4f);
                case WeaponType.BurstRifle: return (10, 2.2f);
                case WeaponType.ViperDuals: return (16, 2.0f);
                case WeaponType.ScrapBlunderbuss: return (2, 2.2f);
                case WeaponType.FlakCannon: return (4, 2.6f);
                case WeaponType.ApexLmg: return (60, 4.0f);
            }
            switch (cat)
            {
                case WeaponCategory.Pistolet: return (12, 1.6f);
                case WeaponCategory.Pm: return (25, 2.0f);
                case WeaponCategory.Pompe: return (6, 2.6f);
                case WeaponCategory.Fusil: return (25, 2.3f);
                case WeaponCategory.Precision: return (8, 2.6f);
                default: return (30, 3.0f);
            }
        }

        /// <summary>
        /// Vision selon l'arme en main : précision = loin et étroit, pompe = près et large, fusil = intermédiaire.
        /// </summary>
        private static (float range, float angle) Vision(WeaponCategory cat, WeaponType t)
        {
            // Vision réduite (v0.12) : on voit moins loin, l'information se gagne (capteurs, pings, repérage)
            if (t == WeaponType.Sniper) return (18f, 36f);
            switch (cat)
            {
                case WeaponCategory.Pistolet: return (9f, 84f);
                case WeaponCategory.Pm: return (8.5f, 96f);
                case WeaponCategory.Pompe: return (7f, 112f);
                case WeaponCategory.Fusil: return (11f, 74f);
                case WeaponCategory.Precision: return (15f, 48f);
                case WeaponCategory.Lourde: return (10.5f, 70f);
                default: return (10f, 86f);
            }
        }

        public static string CategoryLabel(WeaponCategory c)
        {
            switch (c)
            {
                case WeaponCategory.Pistolet: return "Pistolets";
                case WeaponCategory.Pm: return "PM";
                case WeaponCategory.Pompe: return "Fusils à pompe";
                case WeaponCategory.Fusil: return "Fusils";
                case WeaponCategory.Precision: return "Précision";
                default: return "Lourdes";
            }
        }

        public static WeaponStats GetByIndex(int index)
        {
            if (index < 0 || index >= Weapons.Count) return Weapons[0];
            return Weapons[index];
        }
    }
}
