using Breachline.Game;
using Breachline.Vext;
using NUnit.Framework;

namespace Breachline.Tests
{
    public class OnlinePlayTests
    {
        private const int Version = HostConnectionGate.ProtocolVersion;

        private static OnlineServerInfo Server(string address, int players = 0, int version = Version) =>
            new OnlineServerInfo { address = address, players = players, maxPlayers = 10, protocolVersion = version };

        [Test]
        public void Parse_ReadsTheApiAnswer()
        {
            var servers = OnlinePlay.Parse("{\"success\":true,\"servers\":[{\"address\":\"203.0.113.7:7777\",\"players\":3,\"maxPlayers\":10,\"inMatch\":true,\"protocolVersion\":2}]}");
            Assert.AreEqual(1, servers.Length);
            Assert.AreEqual("203.0.113.7:7777", servers[0].address);
            Assert.AreEqual(3, servers[0].players);
            Assert.IsTrue(servers[0].inMatch);
            Assert.AreEqual(0, OnlinePlay.Parse("{\"success\":true,\"servers\":[]}").Length);
        }

        [TestCase(null)]
        [TestCase("")]
        [TestCase("<html>Bad gateway</html>")]
        public void Parse_ReturnsNull_WhenTheAnswerIsNotReadable(string json) => Assert.IsNull(OnlinePlay.Parse(json));

        [Test]
        public void Choose_TakesTheFirstServerOfThisVersion()
        {
            var problem = OnlinePlay.Choose(new[] { Server("bad:1"), Server("203.0.113.1:7777", 5, Version + 1), Server("203.0.113.2:7778"), Server("203.0.113.3:7777") }, Version, out NetworkEndpoint endpoint);
            Assert.AreEqual(OnlineProblem.None, problem);
            Assert.AreEqual("203.0.113.2:7778", endpoint.ToString());
        }

        [Test]
        public void Choose_StillTriesAFullServer()
        {
            Assert.AreEqual(OnlineProblem.None, OnlinePlay.Choose(new[] { Server("203.0.113.1:7777", 10) }, Version, out _));
        }

        [Test]
        public void Choose_NamesTheProblem()
        {
            Assert.AreEqual(OnlineProblem.VextUnreachable, OnlinePlay.Choose(null, Version, out _));
            Assert.AreEqual(OnlineProblem.NoServer, OnlinePlay.Choose(new OnlineServerInfo[0], Version, out _));
            Assert.AreEqual(OnlineProblem.OtherVersion, OnlinePlay.Choose(new[] { Server("203.0.113.1:7777", 0, Version + 1) }, Version, out _));
        }

        [Test]
        public void Refusals_AreRetriedOnlyWhenTheyCanGoAway()
        {
            Assert.AreEqual(OnlineProblem.ServerFull, OnlinePlay.FromRefusal(HostConnectionGate.RoomFullReason));
            Assert.AreEqual(OnlineProblem.AccountCheckUnavailable, OnlinePlay.FromRefusal(HostConnectionGate.CheckUnavailableReason));
            Assert.AreEqual(OnlineProblem.ServerUnreachable, OnlinePlay.FromRefusal(""));
            Assert.IsNull(OnlinePlay.FromRefusal(HostConnectionGate.NotSignedInReason));
            Assert.IsFalse(OnlinePlay.CanRetry(OnlineProblem.OtherVersion));
            Assert.IsFalse(OnlinePlay.CanRetry(OnlineProblem.SessionExpired));
            Assert.IsTrue(OnlinePlay.CanRetry(OnlineProblem.NoServer));
        }

        /// <summary>Vext issues 20 tickets per minute and lists servers 60 times per minute.</summary>
        [Test]
        public void EveryProblem_HasAMessage_AndADelayWithinTheApiLimits()
        {
            foreach (OnlineProblem problem in System.Enum.GetValues(typeof(OnlineProblem)))
            {
                if (problem != OnlineProblem.None) Assert.IsNotEmpty(OnlinePlay.Message(problem));
                float firstMinute = 0f;
                int tries = 0;
                while (firstMinute < 60f) firstMinute += OnlinePlay.RetryDelay(problem, ++tries);
                Assert.LessOrEqual(tries, 15, problem.ToString());
            }
        }
    }
}
