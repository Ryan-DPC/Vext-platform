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
        public void BotInstance_NeverInheritsThePlayerToken()
        {
            var cfg = VextBridge.ParseLaunchContext(
                new[] { "Breachline.exe", "--vext-bot", "--vext-ipc-port", "5000" },
                null, "player-token", "{\"id\":\"u1\",\"username\":\"Ryan\"}");

            Assert.IsFalse(cfg.HasAuth);
            Assert.AreEqual(0, cfg.IpcPort);
            Assert.AreEqual(string.Empty, cfg.UserId);
        }
    }
}
