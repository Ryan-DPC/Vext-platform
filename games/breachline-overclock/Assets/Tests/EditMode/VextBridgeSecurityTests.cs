using Breachline.Combat;
using Breachline.Player;
using Breachline.Vext;
using NUnit.Framework;

namespace Breachline.Tests
{
    public class VextBridgeSecurityTests
    {
        [TestCase(null, VextBridge.DefaultApiBaseUrl)]
        [TestCase("", VextBridge.DefaultApiBaseUrl)]
        [TestCase("https://hoopslive.ch/vext/", "https://hoopslive.ch/vext")]
        [TestCase("http://127.0.0.1:3000", "http://127.0.0.1:3000")]
        [TestCase("http://localhost:3000/", "http://localhost:3000")]
        [TestCase("http://evil.example.com/vext", VextBridge.DefaultApiBaseUrl)]
        [TestCase("file:///C:/Windows", VextBridge.DefaultApiBaseUrl)]
        [TestCase("https://user:pass@hoopslive.ch/vext", VextBridge.DefaultApiBaseUrl)]
        [TestCase("https://hoopslive.ch/vext?x=1", VextBridge.DefaultApiBaseUrl)]
        [TestCase("not a url", VextBridge.DefaultApiBaseUrl)]
        public void SanitizeApiUrl_AcceptsHttpsOrLoopbackOnly(string input, string expected)
        {
            Assert.AreEqual(expected, VextBridge.SanitizeApiUrl(input));
        }

        [Test]
        public void ParseLaunchContext_RejectsInsecureApiArgument()
        {
            var cfg = VextBridge.ParseLaunchContext(
                new[] { "Breachline.exe", "--vext-api", "http://attacker.test" },
                null, "token", null);

            Assert.AreEqual(VextBridge.DefaultApiBaseUrl, cfg.ApiBaseUrl);
        }

        [Test]
        public void JsonEscape_EscapesQuotesBackslashesAndControlCharacters()
        {
            Assert.AreEqual("a\\\"b\\\\c\\nd\\u0001", VextBridge.JsonEscape("a\"b\\c\nd\u0001"));
            Assert.AreEqual(string.Empty, VextBridge.JsonEscape(null));
        }

        [Test]
        public void BuildMatchResultJson_UsesLocalPointOfView()
        {
            Assert.AreEqual(
                "{\"gameKey\":\"breachline-overclock\",\"lobbyId\":\"L\\\"1\",\"outcome\":\"win\",\"teamScore\":3,\"opponentScore\":1}",
                VextBridge.BuildMatchResultJson("L\"1", true, 3, 1));
            Assert.AreEqual(
                "{\"gameKey\":\"breachline-overclock\",\"outcome\":\"draw\",\"teamScore\":2,\"opponentScore\":2}",
                VextBridge.BuildMatchResultJson(null, null, 2, 2));
            StringAssert.Contains("\"outcome\":\"loss\"", VextBridge.BuildMatchResultJson("x", false, 0, -4));
            StringAssert.Contains("\"opponentScore\":0", VextBridge.BuildMatchResultJson("x", false, 0, -4));
        }

        [Test]
        public void BuildLoginJson_MatchesTheLoginRoute()
        {
            Assert.AreEqual("{\"username\":\"me@example.com\",\"password\":\"p\\\"w\"}", VextBridge.BuildLoginJson(" me@example.com ", "p\"w"));
        }

        [Test]
        public void BotInstance_NeverInheritsThePlayerToken()
        {
            var cfg = VextBridge.ParseLaunchContext(
                new[] { "Breachline.exe", "--vext-bot", "--vext-ipc-port", "5000" },
                null, "player-token", "{\"id\":\"u1\",\"username\":\"Ryan\"}");

            Assert.IsFalse(cfg.HasAuth);
            Assert.AreEqual(0, cfg.IpcPort);
            Assert.AreEqual(string.Empty, cfg.UserId);
        }

        [TestCase("Ryan", "Ryan")]
        [TestCase("  Ryan  ", "Ryan")]
        [TestCase("<size=200>Big</size>", "size=200Big/size")]
        [TestCase("a\nb\tc", "abc")]
        [TestCase("   ", "fallback")]
        [TestCase("<>", "fallback")]
        public void SanitizePlayerName_StripsMarkupAndControlCharacters(string raw, string expected)
        {
            Assert.AreEqual(expected, NetworkPlayerController2D.SanitizePlayerName(raw, "fallback"));
        }

        [Test]
        public void SanitizePlayerName_FitsTheNetworkField()
        {
            string name = NetworkPlayerController2D.SanitizePlayerName(new string('\u00E9', 60) + "\U0001F600", "fallback");

            Assert.LessOrEqual(System.Text.Encoding.UTF8.GetByteCount(name), NetworkPlayerController2D.MaxPlayerNameBytes);
            Assert.AreEqual(NetworkPlayerController2D.MaxPlayerNameChars, name.Length);
        }

        [TestCase(0f, 0f)]
        [TestCase(0.5f, 0.5f)]
        [TestCase(-3f, 0f)]
        [TestCase(99f, 1.4f)]
        [TestCase(float.PositiveInfinity, 1.4f)]
        [TestCase(float.NaN, 1.4f)]
        public void SanitizeMovementFactor_NeverGrantsAccuracyToInvalidValues(float reported, float expected)
        {
            Assert.AreEqual(expected, NetworkWeapon2D.SanitizeMovementFactor(reported));
        }

        [Test]
        public void SanitizePlayerName_NeverSplitsAnEmoji()
        {
            string name = NetworkPlayerController2D.SanitizePlayerName(new string('a', 23) + "\U0001F600", "fallback");

            Assert.AreEqual(new string('a', 23) + "\U0001F600", name);
        }

        [Test]
        public void HostConnectionGate_ClientAndHostShareTheSameNetcodeConfigHash()
        {
            var hostObject = new UnityEngine.GameObject("host");
            var clientObject = new UnityEngine.GameObject("client");
            try
            {
                var host = hostObject.AddComponent<Unity.Netcode.NetworkManager>();
                var client = clientObject.AddComponent<Unity.Netcode.NetworkManager>();
                host.NetworkConfig = new Unity.Netcode.NetworkConfig();
                client.NetworkConfig = new Unity.Netcode.NetworkConfig();
                Breachline.Game.HostConnectionGate.Install(host);
                Assert.AreNotEqual(host.NetworkConfig.GetConfig(false), client.NetworkConfig.GetConfig(false));

                Breachline.Game.HostConnectionGate.EnableApproval(client);
                Assert.AreEqual(host.NetworkConfig.GetConfig(false), client.NetworkConfig.GetConfig(false));
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(hostObject);
                UnityEngine.Object.DestroyImmediate(clientObject);
            }
        }

        [TestCase(true, 50, 0, null)]
        [TestCase(false, 0, 0, null)]
        [TestCase(false, 9, 0, null)]
        [TestCase(false, 10, 0, "room full")]
        [TestCase(false, 1, 4096, "invalid payload")]
        public void HostConnectionGate_RefusesFullRoomsAndOversizedPayloads(bool isHost, int connected, int payload, string expected)
        {
            Assert.AreEqual(expected, Breachline.Game.HostConnectionGate.Evaluate(isHost, connected, payload));
        }
    }
}
