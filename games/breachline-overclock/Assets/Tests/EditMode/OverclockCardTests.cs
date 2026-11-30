using System;
using NUnit.Framework;
using Breachline.Cards;
using Breachline.Combat;
using Breachline.Player;
using Breachline.Vext;

namespace Breachline.Tests
{
    public class OverclockCardTests
    {
        [Test]
        public void PickRandomOptions_ReturnsUniqueCardsUpToCatalogSize()
        {
            var picked = OverclockCardCatalog.PickRandomOptions(3, new Random(42));
            Assert.AreEqual(3, picked.Count);
            Assert.AreNotEqual(picked[0].Id, picked[1].Id);
            Assert.AreNotEqual(picked[1].Id, picked[2].Id);
            Assert.AreNotEqual(picked[0].Id, picked[2].Id);
        }

        [Test]
        public void ApplyCard_StacksModifiersAndClampsBounds()
        {
            var mods = PlayerModifiers.Default;
            var ricochet = OverclockCardCatalog.GetById("ricochet_rounds");
            var cannon = OverclockCardCatalog.GetById("glass_cannon");

            mods = OverclockCardCatalog.ApplyCard(mods, ricochet);
            mods = OverclockCardCatalog.ApplyCard(mods, cannon);

            Assert.AreEqual(1, mods.ExtraRicochets);
            Assert.AreEqual(1.50f, mods.DamageMultiplier, 0.001f);
            Assert.AreEqual(-25, mods.MaxHealthBonus);
        }

        [Test]
        public void VextBridge_ParsesCommandLineArgsAndEnvUser()
        {
            var cfg = VextBridge.ParseLaunchContext(
                new[]
                {
                    "Breachline.exe",
                    "--vext-api", "https://hoopslive.ch/vext/",
                    "--vext-token", "jwt-123",
                    "--vext-lobby", "lobby-9"
                },
                null,
                null,
                "{\"id\":\"u1\",\"username\":\"RyanVext\",\"elo\":1350,\"tokens\":400}"
            );

            Assert.IsTrue(cfg.HasAuth);
            Assert.AreEqual("https://hoopslive.ch/vext", cfg.ApiBaseUrl);
            Assert.AreEqual("jwt-123", cfg.AuthToken);
            Assert.AreEqual("lobby-9", cfg.LobbyId);
            Assert.AreEqual("u1", cfg.UserId);
            Assert.AreEqual("RyanVext", cfg.Username);
            Assert.AreEqual(1350, cfg.Elo);
        }

        [Test]
        public void VextBridge_ParsesFriendsAndGroupsJson()
        {
            var friends = VextBridge.ParseFriendsJson("[{\"id\":\"f1\",\"username\":\"Alex\",\"status\":\"online\"},{\"id\":\"f2\",\"username\":\"Sam\",\"status\":\"offline\"}]");
            var groups = VextBridge.ParseGroupsJson("[{\"id\":\"g1\",\"name\":\"Team Alpha\",\"members\":[\"u1\",\"f1\"]}]");

            Assert.AreEqual(2, friends.Count);
            Assert.AreEqual("Alex", friends[0].username);
            Assert.AreEqual("online", friends[0].status);

            Assert.AreEqual(1, groups.Count);
            Assert.AreEqual("Team Alpha", groups[0].name);
            Assert.AreEqual(2, groups[0].members.Length);
        }

        [Test]
        public void WeaponCatalog_ReturnsValidWeaponsAndFallbacks()
        {
            Assert.AreEqual(20, WeaponCatalog.All.Count);
            Assert.AreEqual(5, WeaponCatalog.GetByIndex(1).Pellets);
            Assert.AreEqual(1, WeaponCatalog.GetByIndex(2).BonusRicochets);
            Assert.AreEqual(WeaponType.Carbine, WeaponCatalog.GetByIndex(-1).Type);
        }

        [Test]
        public void OperatorSkins_ResolvesTeamColorsForAllSkins()
        {
            Assert.AreEqual(4, OperatorSkins.All.Count);
            Assert.AreNotEqual(OperatorSkins.ResolveColor(0, 0), OperatorSkins.ResolveColor(0, 1));
            Assert.AreNotEqual(OperatorSkins.ResolveColor(2, 0), OperatorSkins.ResolveColor(0, 0));
        }
    }
}
