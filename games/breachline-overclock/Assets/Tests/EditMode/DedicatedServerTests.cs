using Breachline.Game;
using Breachline.Vext;
using NUnit.Framework;

namespace Breachline.Tests
{
    public class DedicatedServerTests
    {
        private static VextLaunchConfig Parse(params string[] args) =>
            VextBridge.ParseLaunchContext(args, null, "token", "{\"id\":\"u1\",\"username\":\"me\"}");

        [Test]
        public void Server_ReadsItsOptions()
        {
            var cfg = Parse("Breachline", "--server", "--port", "7801", "--format", "3", "--empty-minutes", "0.5");
            Assert.IsTrue(cfg.IsServer);
            Assert.AreEqual(7801, cfg.Port);
            Assert.AreEqual(3, cfg.ServerFormat);
            Assert.AreEqual(0.5f, cfg.ServerEmptyMinutes);
        }

        [Test]
        public void Server_NeverUsesAPlayerAccountOrPlays()
        {
            var cfg = Parse("Breachline", "--server", "--bot-host", "--autotest", "out");
            Assert.IsFalse(cfg.HasAuth);
            Assert.IsEmpty(cfg.UserId);
            Assert.IsFalse(cfg.IsBot);
            Assert.IsFalse(cfg.AutoPilot);
        }

        [TestCase("--port", "80")]
        [TestCase("--port", "70000")]
        [TestCase("--port", "abc")]
        [TestCase("--format", "2")]
        [TestCase("--format", "6")]
        [TestCase("--empty-minutes", "0")]
        public void InvalidOptions_KeepTheDefaults(string option, string value)
        {
            var cfg = Parse("Breachline", "--server", option, value);
            Assert.AreEqual(NetworkEndpoint.DefaultPort, cfg.Port);
            Assert.AreEqual(VextBridge.DefaultServerFormat, cfg.ServerFormat);
            Assert.AreEqual(VextBridge.DefaultServerEmptyMinutes, cfg.ServerEmptyMinutes);
        }

        [Test]
        public void Player_KeepsItsAccountAndTheDefaultPort()
        {
            var cfg = Parse("Breachline");
            Assert.IsFalse(cfg.IsServer);
            Assert.IsTrue(cfg.HasAuth);
            Assert.AreEqual(7777, cfg.Port);
        }

        [TestCase("192.168.1.20", "192.168.1.20", 7777)]
        [TestCase(" 192.168.1.20:7801 ", "192.168.1.20", 7801)]
        [TestCase("::1", "::1", 7777)]
        public void Endpoint_ParsesAddressAndPort(string text, string address, int port)
        {
            Assert.IsTrue(NetworkEndpoint.TryParse(text, NetworkEndpoint.DefaultPort, out var endpoint));
            Assert.AreEqual(address, endpoint.Address);
            Assert.AreEqual(port, endpoint.Port);
        }

        [TestCase("")]
        [TestCase(":7777")]
        [TestCase("192.168.1.20:")]
        [TestCase("192.168.1.20:99999")]
        public void Endpoint_RejectsInvalidText(string text)
        {
            Assert.IsFalse(NetworkEndpoint.TryParse(text, NetworkEndpoint.DefaultPort, out _));
        }

        [TestCase(7801, 7801)]
        [TestCase(0, 7777)]
        [TestCase(-1, 7777)]
        [TestCase(70000, 7777)]
        public void RoomPort_FallsBackToTheDefault(int fromApi, int expected)
        {
            Assert.AreEqual(expected, NetworkEndpoint.PortOrDefault(fromApi));
        }

        [Test]
        public void Gate_FollowsTheServerFormat()
        {
            Assert.IsNull(HostConnectionGate.Evaluate(false, 5, 0, 6));
            Assert.AreEqual(HostConnectionGate.RoomFullReason, HostConnectionGate.Evaluate(false, 6, 0, 6));
        }
    }
}
