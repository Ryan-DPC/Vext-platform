using System.Collections.Generic;
using UnityEngine;

namespace Breachline.UI
{
    /// <summary>
    /// Ping shown to the player: the network round trip to the server. The transport's own figure also counts the wait
    /// for the next frame of the server and of the game, 20 to 60 ms that are not the player's connection: it is only
    /// used when the server does not answer pings.
    /// </summary>
    public class PingMeter
    {
        public const float SampleWindow = 5f, PingEvery = 1f, PingTimeout = 2f, KeepSeconds = 8f;

        private readonly Queue<(float time, int ms)> _transport = new Queue<(float, int)>();
        private readonly List<int> _pings = new List<int>();
        private float _lastAnswer = float.NegativeInfinity, _sentAt = float.NegativeInfinity;
        private Ping _pending;
        private string _address;

        /// <summary>Call regularly with the server's address and the transport's round trip.</summary>
        public void Update(string address, int transportMs, float now)
        {
            if (address != _address) { Reset(); _address = address; }
            AddTransportSample(transportMs, now);
            if (_pending != null && (_pending.isDone || now - _sentAt > PingTimeout))
            {
                if (_pending.isDone && _pending.time >= 0) AddPing(_pending.time, now);
                _pending.DestroyPing();
                _pending = null;
            }
            // Unity's ping only takes numeric addresses
            if (_pending == null && now - _sentAt >= PingEvery && System.Net.IPAddress.TryParse(address, out _))
            {
                _sentAt = now;
                _pending = new Ping(address);
            }
        }

        public void AddPing(int ms, float now)
        {
            _lastAnswer = now;
            _pings.Add(ms);
            if (_pings.Count > 5) _pings.RemoveAt(0);
        }

        public void AddTransportSample(int ms, float now)
        {
            if (ms > 0) _transport.Enqueue((now, ms));
            while (_transport.Count > 0 && now - _transport.Peek().time > SampleWindow) _transport.Dequeue();
        }

        /// <summary>Median of the last pings, or the transport's best recent figure; 0 when nothing is known yet.</summary>
        public int Current(float now)
        {
            if (_pings.Count > 0 && now - _lastAnswer <= KeepSeconds)
            {
                var sorted = new List<int>(_pings);
                sorted.Sort();
                return sorted[sorted.Count / 2];
            }
            int best = 0;
            foreach (var (_, ms) in _transport) if (best == 0 || ms < best) best = ms;
            return best;
        }

        public void Reset()
        {
            _pending?.DestroyPing();
            _pending = null;
            _transport.Clear();
            _pings.Clear();
            _lastAnswer = _sentAt = float.NegativeInfinity;
        }
    }
}
