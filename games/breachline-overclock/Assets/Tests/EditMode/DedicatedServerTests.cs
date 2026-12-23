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
        public void Roster_ReturningPlayerCanTakeBackItsPlaceOnAFullServer()
        {
            var roster = new AccountRoster();
            roster.Admit(1, "u1", "Ana", 2, 0d);
            roster.Admit(2, "u2", "Bob", 2, 0d);
            Assert.IsFalse(roster.TryFindClient("u3", out _));
            Assert.IsTrue(roster.TryFindClient("u2", out ulong older));
            Assert.AreEqual(2, older);
            roster.Remove(older);
            Assert.IsNull(roster.Admit(3, "u2", "Bob", 2, 1d));
        }

        [TestCase(false, 7, 3)]
        [TestCase(true, -1, 0)]
        public void ReturningPlayer_LosesEquipmentOnlyWhenLeavingAFight(bool duringFight, int primary, int gear)
        {
            var returning = new ReturningPlayers();
            returning.Save("u1", 1, new PlayerLoadout { Credits = 1200, Primary = 7, Secondary = -1, Utilities = 1, Gear = 3 }, duringFight);
            Assert.IsTrue(returning.TryTake("u1", out int team, out PlayerLoadout loadout));
            Assert.AreEqual(1, team);
            Assert.AreEqual(1200, loadout.Credits);
            Assert.AreEqual(primary, loadout.Primary);
            Assert.AreEqual(-1, loadout.Secondary);
            Assert.AreEqual(gear, loadout.Gear);
            Assert.IsFalse(returning.TryTake("u1", out _, out _), "restored once");
        }

        [Test]
        public void ReturningPlayer_FollowsTheHalftimeResetAndGuestsAreNotRemembered()
        {
            var returning = new ReturningPlayers();
            returning.Save(null, 0, PlayerLoadout.Empty(500), false);
            Assert.IsFalse(returning.TryTake(null, out _, out _));
            returning.Save("u1", 0, new PlayerLoadout { Credits = 9000, Primary = 7, Secondary = 2 }, false);
            returning.ResetEconomy(800);
            Assert.IsTrue(returning.TryTake("u1", out _, out PlayerLoadout loadout));
            Assert.AreEqual(800, loadout.Credits);
            Assert.AreEqual(-1, loadout.Primary);
        }

        [TestCase(1, 1, 2, 3, 1, TestName = "Returning: same team even when it is the larger one")]
        [TestCase(1, 1, 3, 3, 0, TestName = "Returning: other team when the place was taken")]
        [TestCase(-1, 2, 1, 3, 1, TestName = "New player: smaller team")]
        [TestCase(-1, 0, 0, 0, 0, TestName = "Player host without a format")]
        public void JoiningPlayer_GetsATeam(int previous, int team0, int team1, int format, int expected)
        {
            Assert.AreEqual(expected, ReturningPlayers.ChooseTeam(previous, team0, team1, format));
        }

        [Test]
        public void Forfeit_LeavesTimeToComeBack()
        {
            var rule = new ForfeitRule();
            Assert.AreEqual(-1, rule.Update(1, 1, 0f));
            Assert.AreEqual(-1, rule.Update(0, 1, 10f));
            Assert.AreEqual(-1, rule.Update(0, 1, 69f));
            Assert.AreEqual(-1, rule.Update(1, 1, 69.5f), "came back in time");
            Assert.AreEqual(-1, rule.Update(0, 1, 80f));
            Assert.AreEqual(0, rule.Update(0, 1, 140f));
        }

        [TestCase(4f, -1)]
        [TestCase(6f, 1)]
        public void Forfeit_WhenEveryoneLeft_TheFirstTeamGoneLoses(float lead, int expected)
        {
            var rule = new ForfeitRule();
            rule.Update(2, 2, 0f);
            rule.Update(1, 0, 10f);
            Assert.AreEqual(expected, rule.Update(0, 0, 10f + lead));
        }

        [Test]
        public void Forfeit_NoLoserWhenEveryoneIsCutOffAtOnce()
        {
            var rule = new ForfeitRule();
            rule.Update(1, 1, 0f);
            Assert.AreEqual(-1, rule.Update(0, 0, 100f));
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
        public void MatchReport_ListsEveryVerifiedPlayerOnce()
        {
            var report = new MatchReport();
            report.Begin();
            report.Add("aaaaaaaaaaaaaaaaaaaaaaaa", 0);
            report.Add("bbbbbbbbbbbbbbbbbbbbbbbb", 0);
            report.Add("bbbbbbbbbbbbbbbbbbbbbbbb", 1); // came back in the other team
            report.Add(null, 1);
            string json = report.Finish(5, 3);
            StringAssert.IsMatch("^{\"matchId\":\"[a-f0-9]{32}\",\"team0Score\":5,\"team1Score\":3,\"players\":\\[" +
                "{\"userId\":\"a{24}\",\"team\":0},{\"userId\":\"b{24}\",\"team\":1}\\]}$", json);
            Assert.IsNull(report.Finish(5, 3), "a match is reported once");
        }

        [Test]
        public void MatchReport_IsEmptyWithoutAFinishedMatchOrVerifiedPlayers()
        {
            var report = new MatchReport();
            report.Add("aaaaaaaaaaaaaaaaaaaaaaaa", 0);
            Assert.IsNull(report.Finish(5, 0), "no match started");
            report.Begin();
            Assert.IsNull(report.Finish(5, 0), "players from before the match do not count");
            report.Begin();
            report.Add("aaaaaaaaaaaaaaaaaaaaaaaa", 0);
            report.Cancel();
            Assert.IsNull(report.Finish(0, 0), "abandoned match");
        }

        [Test]
        public void MatchReport_HasANewIdForARematch()
        {
            var report = new MatchReport();
            report.Begin();
            report.Add("aaaaaaaaaaaaaaaaaaaaaaaa", 0);
            string first = report.Finish(5, 0);
            report.Begin();
            report.Add("aaaaaaaaaaaaaaaaaaaaaaaa", 0);
            Assert.AreNotEqual(first, report.Finish(5, 0));
        }

        [Test]
        public void Roster_GivesTheVerifiedUserId()
        {
            var roster = new AccountRoster();
            Assert.IsNull(roster.Admit(7, "aaaaaaaaaaaaaaaaaaaaaaaa", "Ana#0001", 10, 0d));
            Assert.IsTrue(roster.TryGetUserId(7, out string userId));
            Assert.AreEqual("aaaaaaaaaaaaaaaaaaaaaaaa", userId);
            Assert.IsFalse(roster.TryGetUserId(8, out _));
        }

        [Test]
        public void Gate_FollowsTheServerFormat()
        {
            Assert.IsNull(HostConnectionGate.Evaluate(false, 5, 0, 6));
            Assert.AreEqual(HostConnectionGate.RoomFullReason, HostConnectionGate.Evaluate(false, 6, 0, 6));
        }
    }
}
