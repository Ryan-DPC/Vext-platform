using Breachline.UI;
using NUnit.Framework;

namespace Breachline.Tests
{
    public class PingMeterTests
    {
        [Test]
        public void NothingKnownYet_IsZero() => Assert.AreEqual(0, new PingMeter().Current(0f));

        [Test]
        public void ShowsTheNetworkPing_NotTheWaitForFrames()
        {
            var meter = new PingMeter();
            meter.AddTransportSample(93, 1f);
            meter.AddPing(58, 1f);
            Assert.AreEqual(58, meter.Current(1f));
        }

        [Test]
        public void OneSlowPing_DoesNotShow_ButALastingOneDoes()
        {
            var meter = new PingMeter();
            foreach (int ms in new[] { 58, 59, 240, 58, 58 }) meter.AddPing(ms, 1f);
            Assert.AreEqual(58, meter.Current(1f));
            foreach (int ms in new[] { 150, 151, 152 }) meter.AddPing(ms, 2f);
            Assert.GreaterOrEqual(meter.Current(2f), 150);
        }

        [Test]
        public void WithoutAnswer_FallsBackToTheTransportsBestRecentFigure()
        {
            var meter = new PingMeter();
            meter.AddTransportSample(60, 0f);
            meter.AddTransportSample(99, 6f);
            meter.AddTransportSample(83, 7f);
            Assert.AreEqual(83, meter.Current(7f), "the figure of 7 s ago is forgotten");
            meter.AddPing(58, 8f);
            Assert.AreEqual(83, meter.Current(8f + PingMeter.KeepSeconds + 0.1f), "answers stopped");
        }
    }
}
