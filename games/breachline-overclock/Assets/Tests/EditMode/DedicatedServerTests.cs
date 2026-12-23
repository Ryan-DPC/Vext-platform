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
        public void Server_ChecksAccountsUnlessGuestsAreAllowed()
        {
            Assert.IsFalse(Parse("Breachline", "--server").AllowGuests);
            var cfg = Parse("Breachline", "--server", "--allow-guests", "--public-address", "203.0.113.7:7777");
            Assert.IsTrue(cfg.AllowGuests);
            Assert.AreEqual("203.0.113.7:7777", cfg.PublicAddress);
        }

        [Test]
        public void Ticket_IsReadOnlyWhenWellFormed()
        {
            string ticket = new string('a', 41) + "-_";
            Assert.AreEqual(ticket, VextAccountGate.ReadTicket(System.Text.Encoding.ASCII.GetBytes(ticket)));
            Assert.IsNull(VextAccountGate.ReadTicket(null));
            Assert.IsNull(VextAccountGate.ReadTicket(new byte[0]));
            Assert.IsNull(VextAccountGate.ReadTicket(new byte[VextAccountGate.TicketLength]));
            Assert.IsNull(VextAccountGate.ReadTicket(System.Text.Encoding.ASCII.GetBytes(ticket + "a")));
            Assert.IsNull(VextAccountGate.ReadTicket(System.Text.Encoding.ASCII.GetBytes(new string('a', 42) + "\"")));
        }

        [TestCase("203.0.113.7:7777", "203.0.113.7:7777", true)]
        [TestCase("198.51.100.1:7777", "203.0.113.7:7777", false)]
        [TestCase(null, "203.0.113.7:7777", false)]
        [TestCase("198.51.100.1:7777", null, true)]
        public void Ticket_MustNameThisServer(string ticketServer, string publicAddress, bool expected)
        {
            Assert.AreEqual(expected, VextAccountGate.IsForThisServer(ticketServer, publicAddress));
        }

        [Test]
        public void Roster_AllowsOneConnectionPerAccount()
        {
            var roster = new AccountRoster();
            Assert.IsNull(roster.Admit(1, "u1", "Ana", 2, 0d));
            Assert.AreEqual(HostConnectionGate.AlreadyConnectedReason, roster.Admit(2, "u1", "Ana", 2, 0d));
            Assert.AreEqual(HostConnectionGate.NotSignedInReason, roster.Admit(2, "", "x", 2, 0d));
            Assert.IsNull(roster.Admit(2, "u2", "Bob", 2, 0d));
            Assert.AreEqual(HostConnectionGate.RoomFullReason, roster.Admit(3, "u3", "Cat", 2, 0d));
            Assert.IsTrue(roster.TryGetUsername(2, out string name));
            Assert.AreEqual("Bob", name);

            roster.Remove(1);
            Assert.IsNull(roster.Admit(4, "u1", "Ana", 2, 0d));
        }

        [Test]
        public void Roster_ForgetsClientsThatNeverFinishedConnecting()
        {
            var roster = new AccountRoster();
            roster.Admit(1, "u1", "Ana", 10, 0d);
            roster.Admit(2, "u2", "Bob", 10, 0d);
            roster.Prune(id => id == 2, AccountRoster.AdmissionGraceSeconds);
            Assert.AreEqual(2, roster.Count);
            roster.Prune(id => id == 2, AccountRoster.AdmissionGraceSeconds + 1d);
            Assert.AreEqual(1, roster.Count);
            Assert.IsNull(roster.Admit(3, "u1", "Ana", 10, 20d));
        }

        [TestCase(0, 0, 3, false)]
        [TestCase(1, 1, 3, false)]
        [TestCase(2, 1, 3, false)]
        [TestCase(2, 2, 3, true)]
        [TestCase(5, 4, 3, false)]
        [TestCase(6, 0, 3, true)]
        [TestCase(9, 0, 5, false)]
        [TestCase(10, 0, 5, true)]
        public void WaitingRoom_StartsWhenFullOrEveryoneIsReady(int players, int ready, int format, bool expected)
        {
            Assert.AreEqual(expected, WaitingRoom.ShouldStart(players, ready, format));
        }

        [TestCase(2, 0, 1)]
        [TestCase(1, 1, 0)]
        [TestCase(2, 1, 0)]
        [TestCase(0, 5, 2)]
        public void WaitingRoom_BalancesTeams(int teamA, int teamB, int expected)
        {
            Assert.AreEqual(expected, WaitingRoom.PlayersToMove(teamA, teamB));
        }

        [Test]
        public void Gate_FollowsTheServerFormat()
        {
            Assert.IsNull(HostConnectionGate.Evaluate(false, 5, 0, 6));
            Assert.AreEqual(HostConnectionGate.RoomFullReason, HostConnectionGate.Evaluate(false, 6, 0, 6));
        }
    }
}
