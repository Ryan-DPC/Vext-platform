using System;
using System.Collections.Generic;
using Breachline.Combat;
using UnityEngine;

namespace Breachline.Player
{
    public enum BotLevel { Easy = 0, Normal = 1, Hard = 2, Expert = 3 }

    /// <summary>
    /// How well a bot plays. Only decisions and aim change with the level: speed, fire rate, damage, dashes and vision
    /// are those of any player, and the server checks them the same way.
    /// </summary>
    public struct BotProfile
    {
        /// <summary>Time between seeing an enemy and aiming at it (seconds, random in this interval).</summary>
        public float ReactionMin, ReactionMax;
        /// <summary>Typical aim error when the fight starts (degrees); it shrinks to SettledError of that.</summary>
        public float AimError, SettledError;
        /// <summary>Degrees per second.</summary>
        public float TurnSpeed;
        /// <summary>Share of the target's movement that is anticipated while the bullet flies.</summary>
        public float Lead;
        /// <summary>Shoots when aiming within this angle of the point it wants to hit.</summary>
        public float FireCone;
        /// <summary>Shoots up to this share of the weapon's range (bullets vanish beyond 1).</summary>
        public float RangeUse;
        /// <summary>Side steps started per second in a fight.</summary>
        public float StrafesPerSecond;
        /// <summary>Defends its site instead of chasing, and keeps its flash for enemies behind a corner.</summary>
        public bool Careful;
        /// <summary>Chance to step out of the way of a bullet it sees coming.</summary>
        public float BulletDodge;
        /// <summary>Chance to dodge with a dash when hit.</summary>
        public float DashWhenHit;
        /// <summary>Chance to go behind a wall while reloading or when badly hurt.</summary>
        public float Cover;
        /// <summary>How long it keeps aiming where an enemy disappeared (seconds).</summary>
        public float Memory;
        /// <summary>How far it goes to help a teammate who spotted an enemy.</summary>
        public float SupportRange;
        /// <summary>Angle swept while holding a position, centered on the side enemies come from.</summary>
        public float ScanAngle;
        /// <summary>Spread of the team's departure towards a site (seconds): small = everyone together.</summary>
        public float ExecuteSpread;
        /// <summary>Chance to buy the best kit it can afford instead of a random one.</summary>
        public float SmartBuy;
    }

    public static class BotLevels
    {
        private const string PrefKey = "breachline_bot_level";
        public static readonly string[] Names = { "FACILE", "NORMAL", "DIFFICILE", "EXPERT" };

        private static readonly BotProfile[] Profiles =
        {
            new BotProfile { ReactionMin = 0.70f, ReactionMax = 1.20f, AimError = 14f, SettledError = 0.8f, TurnSpeed = 170f, Lead = 0f, FireCone = 9f, RangeUse = 1.2f,
                StrafesPerSecond = 0.3f, Careful = false, BulletDodge = 0f, DashWhenHit = 0.05f, Cover = 0f, Memory = 0f, SupportRange = 20f, ScanAngle = 360f, ExecuteSpread = 3f, SmartBuy = 0f },
            new BotProfile { ReactionMin = 0.38f, ReactionMax = 0.65f, AimError = 6.5f, SettledError = 0.6f, TurnSpeed = 280f, Lead = 0.55f, FireCone = 6f, RangeUse = 1f,
                StrafesPerSecond = 0.9f, Careful = false, BulletDodge = 0.1f, DashWhenHit = 0.2f, Cover = 0.4f, Memory = 1.2f, SupportRange = 21f, ScanAngle = 160f, ExecuteSpread = 2f, SmartBuy = 0.5f },
            new BotProfile { ReactionMin = 0.25f, ReactionMax = 0.40f, AimError = 2.5f, SettledError = 0.45f, TurnSpeed = 420f, Lead = 0.9f, FireCone = 4f, RangeUse = 1f,
                StrafesPerSecond = 1.3f, Careful = true, BulletDodge = 0.4f, DashWhenHit = 0.45f, Cover = 0.8f, Memory = 2.5f, SupportRange = 17f, ScanAngle = 160f, ExecuteSpread = 1f, SmartBuy = 0.85f },
            new BotProfile { ReactionMin = 0.15f, ReactionMax = 0.24f, AimError = 1f, SettledError = 0.35f, TurnSpeed = 600f, Lead = 1f, FireCone = 2.5f, RangeUse = 1f,
                StrafesPerSecond = 1.5f, Careful = true, BulletDodge = 0.8f, DashWhenHit = 0.7f, Cover = 1f, Memory = 4f, SupportRange = 16f, ScanAngle = 160f, ExecuteSpread = 0.4f, SmartBuy = 1f }
        };

        /// <summary>
        /// Scale of the 5v5 map, for which the support ranges are chosen: a team that helps from too far leaves no chance to
        /// the attackers, so the range follows the size of the map.
        /// </summary>
        public const float SupportMapScale = 1.15f;

        public static BotProfile Get(BotLevel level) => Profiles[Mathf.Clamp((int)level, 0, Profiles.Length - 1)];

        /// <summary>Level chosen in the menu, kept between games.</summary>
        public static BotLevel Selected
        {
            get => (BotLevel)Mathf.Clamp(PlayerPrefs.GetInt(PrefKey, (int)BotLevel.Normal), 0, Names.Length - 1);
            set { PlayerPrefs.SetInt(PrefKey, (int)value); PlayerPrefs.Save(); }
        }

        /// <summary>
        /// Level of the bots of a team. --bot-level wins over the menu; "expert:normal" gives a level to each team
        /// (blue:red), to compare levels.
        /// </summary>
        public static BotLevel ForTeam(int team, string commandLine)
        {
            if (string.IsNullOrEmpty(commandLine)) return Selected;
            string[] parts = commandLine.Split(':');
            return TryParse(parts[Mathf.Clamp(team, 0, parts.Length - 1)], out BotLevel level) ? level : BotLevel.Normal;
        }

        /// <summary>Accepts the French and English names, any case, or 0 to 3.</summary>
        public static bool TryParse(string text, out BotLevel level)
        {
            switch ((text ?? string.Empty).Trim().ToLowerInvariant())
            {
                case "facile": case "easy": case "0": level = BotLevel.Easy; return true;
                case "normal": case "1": level = BotLevel.Normal; return true;
                case "difficile": case "hard": case "2": level = BotLevel.Hard; return true;
                case "expert": case "3": level = BotLevel.Expert; return true;
                default: level = BotLevel.Normal; return false;
            }
        }

        /// <summary>
        /// Point to aim at so that a bullet meets a target moving in a straight line. delay is the age of the target's
        /// position plus the time the shot takes to reach the server (0 on the server).
        /// </summary>
        public static Vector2 LeadPoint(Vector2 shooter, Vector2 target, Vector2 velocity, float bulletSpeed, float delay, float share)
        {
            Vector2 aim = target;
            for (int i = 0; i < 4; i++)
            {
                float flight = (aim - shooter).magnitude / Mathf.Max(1f, bulletSpeed);
                aim = target + velocity * ((delay + flight) * share);
            }
            return aim;
        }

        /// <summary>
        /// Side to step to (unit vector) when a bullet will pass within a body's width, or zero when it will miss or
        /// has already passed.
        /// </summary>
        public static Vector2 DodgeSide(Vector2 body, Vector2 bullet, Vector2 bulletVelocity)
        {
            if (bulletVelocity.sqrMagnitude < 1f) return Vector2.zero;
            Vector2 dir = bulletVelocity.normalized, to = body - bullet;
            if (Vector2.Dot(to, dir) <= 0f) return Vector2.zero;
            Vector2 side = new Vector2(-dir.y, dir.x);
            float miss = Vector2.Dot(to, side);
            if (Mathf.Abs(miss) > 0.6f) return Vector2.zero;
            return miss >= 0f ? side : -side;
        }

        /// <summary>Half the angle a player's body covers at this distance: aiming closer than that changes nothing.</summary>
        public static float BodyAngle(float distance) => Mathf.Atan2(0.35f, Mathf.Max(0.5f, distance)) * Mathf.Rad2Deg;

        private static readonly WeaponType[] BestFirst =
        {
            WeaponType.EchoCarbine, WeaponType.Carbine, WeaponType.PulseRepeater, WeaponType.NeedleDmr
        };

        /// <summary>
        /// Site held by a defender, from its rank in the team: the team is spread evenly over the sites, and the site with
        /// one more defender (or the only one, in 1v1) changes in an order the attackers' choice does not follow.
        /// </summary>
        public static int DefendedSite(int rank, int round, int sites) => sites <= 0 ? 0 : (rank + round / 2) % sites;

        /// <summary>Shop indexes a careful player buys with these credits, in order. Never costs more than the credits.</summary>
        public static List<int> SmartKit(int credits, bool hasPrimary, bool hasSecondary, bool hasArmor)
        {
            var kit = new List<int>();
            int armor = GearCatalog.ShopBase + (int)Gear.Armor, armorPrice = GearCatalog.Prices[(int)Gear.Armor];
            if (!hasPrimary)
            {
                foreach (WeaponType type in BestFirst)
                {
                    int index = WeaponCatalog.IndexOf(type), price = WeaponCatalog.All[index].Price;
                    if (credits < price + (hasArmor ? 0 : armorPrice)) continue;
                    kit.Add(index);
                    credits -= price;
                    hasPrimary = true;
                    break;
                }
            }
            if (!hasPrimary && !hasSecondary)
            {
                int pistol = WeaponCatalog.IndexOf(WeaponType.BouncerNine), price = WeaponCatalog.All[pistol].Price;
                if (credits >= price) { kit.Add(pistol); credits -= price; }
            }
            // Without a rifle, the rest is saved for the next round
            if (!hasPrimary) return kit;
            if (!hasArmor && credits >= armorPrice) { kit.Add(armor); credits -= armorPrice; }
            foreach (UtilityKind kind in new[] { UtilityKind.Flash, UtilityKind.Smoke, UtilityKind.Sensor })
            {
                int price = UtilityCatalog.Prices[(int)kind];
                if (credits < price) continue;
                kit.Add(UtilityCatalog.ShopBase + (int)kind);
                credits -= price;
            }
            return kit;
        }

        /// <summary>
        /// How far behind the middle of its site a defender stands, on its own side (units). About the edge of what the
        /// attackers see from the site: closer, defenders fall before the plant (attackers win 77 % of rounds at 3);
        /// farther, they all come back together to defuse (12 % at 7). Measure in online matches after any change.
        /// </summary>
        public const float DefenderDepth = 4.5f;

        /// <summary>
        /// Post of a defender, from the middle of its site. On the site itself, a few defenders met the whole attacking
        /// team at once, and whoever walks in sees a waiting player first.
        /// </summary>
        public static Vector2 DefenderPost(int team, Vector2 spread) => spread + new Vector2(team == 0 ? -DefenderDepth : DefenderDepth, 0f);

        /// <summary>
        /// Where a bot waits during the buy phase: the point of its camp nearest to its objective, like players do. Left
        /// where they appeared, defenders reached their site only when the attackers could already plant.
        /// </summary>
        public static Vector2 CampExit(Bounds camp, Vector2 objective)
        {
            const float margin = 0.8f;
            return new Vector2(
                Mathf.Clamp(objective.x, camp.min.x + margin, camp.max.x - margin),
                Mathf.Clamp(objective.y, camp.min.y + margin, camp.max.y - margin));
        }
    }
}
