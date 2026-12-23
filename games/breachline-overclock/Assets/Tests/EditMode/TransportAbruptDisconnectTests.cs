using System.Threading;
using NUnit.Framework;
using Unity.Collections;
using Unity.Networking.Transport;

namespace Breachline.Tests
{
    /// <summary>
    /// A game that is killed closes its UDP port without a word. On Windows the packets still sent to it come back
    /// as socket errors, and Unity Transport before 2.7.5 lost one receive buffer for each: the host went deaf after
    /// a few seconds and every other player timed out about 35 s after the crash.
    /// </summary>
    public class TransportAbruptDisconnectTests
    {
        private const int QueueCapacity = 32;

        [Test]
        public void Host_StillHearsTheOthersAfterAClientIsKilled()
        {
            var settings = new NetworkSettings();
            settings.WithNetworkConfigParameters(sendQueueCapacity: QueueCapacity, receiveQueueCapacity: QueueCapacity);
            var host = NetworkDriver.Create(settings);
            var survivor = NetworkDriver.Create(settings);
            var killed = NetworkDriver.Create(settings);
            try
            {
                Assert.AreEqual(0, host.Bind(NetworkEndpoint.LoopbackIpv4)); // free port chosen by the system
                Assert.AreEqual(0, host.Listen());
                var endpoint = NetworkEndpoint.LoopbackIpv4.WithPort(host.GetLocalEndpoint().Port);

                NetworkConnection toKilled = Connect(host, killed, endpoint, out _);
                Connect(host, survivor, endpoint, out NetworkConnection fromSurvivor);
                killed.Dispose(); // no disconnect message: the same as a crash

                for (int i = 0; i < QueueCapacity * 4; i++)
                {
                    Send(host, toKilled);
                    Update(host);
                }

                bool heard = false;
                for (int i = 0; i < 50 && !heard; i++)
                {
                    Send(survivor, fromSurvivor);
                    Update(survivor);
                    Update(host);
                    NetworkEvent.Type type;
                    while ((type = host.PopEvent(out _, out _)) != NetworkEvent.Type.Empty)
                        heard |= type == NetworkEvent.Type.Data;
                }
                Assert.IsTrue(heard, "the host no longer receives anything");
            }
            finally
            {
                if (killed.IsCreated) killed.Dispose();
                survivor.Dispose();
                host.Dispose();
                settings.Dispose();
            }
        }

        private static NetworkConnection Connect(NetworkDriver host, NetworkDriver client, NetworkEndpoint endpoint, out NetworkConnection toHost)
        {
            toHost = client.Connect(endpoint);
            NetworkConnection accepted = default;
            for (int i = 0; i < 200; i++)
            {
                Update(client);
                Update(host);
                if (!accepted.IsCreated) accepted = host.Accept();
                if (accepted.IsCreated && client.PopEvent(out _, out _) == NetworkEvent.Type.Connect) return accepted;
            }
            Assert.Fail("a client could not connect to the local host");
            return default;
        }

        private static void Send(NetworkDriver driver, NetworkConnection connection)
        {
            if (driver.BeginSend(connection, out DataStreamWriter writer) != 0) return;
            writer.WriteInt(1);
            driver.EndSend(writer);
        }

        private static void Update(NetworkDriver driver)
        {
            driver.ScheduleUpdate().Complete();
            Thread.Sleep(2);
        }
    }
}
