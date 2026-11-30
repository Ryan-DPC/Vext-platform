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
    }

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

        public static WeaponStats GetByIndex(int index)
        {
            if (index < 0 || index >= Weapons.Count) return Weapons[0];
            return Weapons[index];
        }
    }
}
