using System.Collections.Generic;
using UnityEngine;

namespace Breachline.Combat
{
    /// <summary>
    /// A player sees the others where they were a moment ago, and its shot takes time to reach the server. The server
    /// therefore tests a bullet against the positions its shooter saw, up to <see cref="MaxRewind"/>. Pure logic.
    /// </summary>
    public static class LagCompensation
    {
        /// <summary>Most a shot can go back in time (seconds): beyond it, a player already behind cover would be hit.</summary>
        public const float MaxRewind = 0.2f;
        /// <summary>
        /// Delay of the other players on a screen, on top of the round trip: the transport's interpolation buffer. Measured
        /// with two local matches: 133 ms seen for a round trip of 82 ms, 266 ms for 184 ms.
        /// </summary>
        public const float ViewBuffer = 0.05f;

        /// <summary>Age, on the server's clock, of what a player sees when its shot arrives (seconds).</summary>
        public static float ViewDelay(ulong roundTripMs) => roundTripMs / 1000f + ViewBuffer;

        public static float RewindFor(ulong roundTripMs) => Mathf.Min(MaxRewind, ViewDelay(roundTripMs));

        /// <summary>First contact of a segment with a circle, as a share of the segment (0 when it starts inside).</summary>
        public static bool HitsCircle(Vector2 from, Vector2 to, Vector2 center, float radius, out float share)
        {
            share = 0f;
            Vector2 offset = from - center, move = to - from;
            float c = offset.sqrMagnitude - radius * radius;
            if (c <= 0f) return true;
            float a = move.sqrMagnitude, b = Vector2.Dot(offset, move);
            if (a < 1e-9f || b >= 0f) return false;
            float d = b * b - a * c;
            if (d < 0f) return false;
            share = (-b - Mathf.Sqrt(d)) / a;
            return share <= 1f;
        }
    }

    /// <summary>Last positions of a player on the server.</summary>
    public sealed class PositionHistory
    {
        private const double Keep = LagCompensation.MaxRewind + 0.3d;
        private readonly List<(double time, Vector2 position)> _points = new List<(double, Vector2)>();

        public void Clear() => _points.Clear();

        public void Add(double time, Vector2 position)
        {
            _points.Add((time, position));
            int old = 0;
            while (old < _points.Count - 1 && time - _points[old + 1].time > Keep) old++;
            if (old > 0) _points.RemoveRange(0, old);
        }

        /// <summary>Position at a past time; the oldest known one before that, the current one when nothing is known.</summary>
        public Vector2 At(double time, Vector2 current)
        {
            if (_points.Count == 0) return current;
            for (int i = _points.Count - 1; i >= 0; i--)
            {
                if (_points[i].time > time) continue;
                if (i == _points.Count - 1) return _points[i].position;
                var (t0, p0) = _points[i];
                var (t1, p1) = _points[i + 1];
                return Vector2.Lerp(p0, p1, t1 > t0 ? (float)((time - t0) / (t1 - t0)) : 1f);
            }
            return _points[0].position;
        }
    }
}
