using System.Collections.Generic;
using UnityEngine;

namespace Breachline.Player
{
    /// <summary>
    /// Server-side speed check for an owner-authoritative player. A follower walks toward the reported
    /// position at the fastest legal speed: an honest player never gets far ahead of it, a teleport or a
    /// speed hack does. Working on net displacement (not path length) keeps leaning and late packets legal.
    /// Three allowances replace a loose speed limit: time not spent walking is kept for a short while (late
    /// packets), each dash of the round is granted once, and the lead covers a lean. Pure logic, no Unity objects.
    /// </summary>
    public sealed class MovementGuard
    {
        /// <summary>Tolerance on the sustained speed (rounding, speed changes known late by the server).</summary>
        public const float SpeedMargin = 1.03f;
        /// <summary>Unused walking time kept for later: a burst of late packets catches up at once.</summary>
        public const float SavedSeconds = 0.5f;
        /// <summary>Largest lead over the follower: a lean from one side to the other (1.6 u) and some jitter.</summary>
        public const float MaxLead = 2.2f;
        /// <summary>Above this lead, a sudden move can only be a dash.</summary>
        public const float DashLead = 1.7f;
        /// <summary>Below this lead the reported position is trusted and becomes the correction target.</summary>
        public const float TrustedLead = 0.5f;
        /// <summary>A dash is recognised by the distance covered over this time, beyond normal running.</summary>
        public const float DashWindow = 0.2f;
        /// <summary>Two updates of a dash; more than a player 1.5 times too fast gains over the window.</summary>
        public const float DashExcess = 0.45f;

        private Vector2 _follower;
        private float _saved;
        private float _dashDistance;
        private readonly Queue<(double time, Vector2 position)> _recent = new Queue<(double, Vector2)>();
        private double _clock;

        public Vector2 LastValid { get; private set; }
        /// <summary>Last accepted position, trusted or not.</summary>
        public Vector2 LastAccepted { get; private set; }
        /// <summary>Largest lead seen, to tell how close honest players get to the limit.</summary>
        public float PeakLead { get; private set; }

        public void Reset(Vector2 position)
        {
            _follower = position;
            _saved = 0f;
            _recent.Clear();
            _recent.Enqueue((_clock, position));
            LastValid = position;
            LastAccepted = position;
        }

        /// <summary>Distance that dashes may still cover until the next call (one per round).</summary>
        public void GrantDashes(float distance) => _dashDistance = Mathf.Max(0f, distance);

        /// <summary>Returns false when the reported position cannot be reached legally.</summary>
        public bool Step(Vector2 reported, float maxSpeed, float deltaTime)
        {
            if (!IsFinite(reported)) return false;
            maxSpeed = Mathf.Max(0f, maxSpeed);
            deltaTime = Mathf.Max(0f, deltaTime);

            _clock += deltaTime;
            float reach = _saved + maxSpeed * SpeedMargin * deltaTime;
            float walked = Mathf.Min(reach, Vector2.Distance(_follower, reported));
            _follower = Vector2.MoveTowards(_follower, reported, walked);
            _saved = Mathf.Min(reach - walked, maxSpeed * SavedSeconds);

            float lead = Vector2.Distance(_follower, reported);
            if (lead > DashLead && _dashDistance > 0f && IsSudden(reported, maxSpeed))
            {
                float dashed = Mathf.Min(lead, _dashDistance);
                _dashDistance -= dashed;
                _follower = Vector2.MoveTowards(_follower, reported, dashed);
                lead -= dashed;
            }
            if (lead > MaxLead) return false;

            PeakLead = Mathf.Max(PeakLead, lead);
            _recent.Enqueue((_clock, reported));
            while (_recent.Count > 1 && _clock - _recent.Peek().time >= DashWindow) _recent.Dequeue();
            LastAccepted = reported;
            if (lead <= TrustedLead) LastValid = reported;
            return true;
        }

        /// <summary>True when the player just went much farther than running allows.</summary>
        private bool IsSudden(Vector2 reported, float maxSpeed)
        {
            var (time, position) = _recent.Peek();
            return Vector2.Distance(position, reported) > maxSpeed * (float)(_clock - time) + DashExcess;
        }

        /// <summary>
        /// True when a player placed somewhere by the server is seen there, or as far as it can have walked since:
        /// its first positions can take a while to come, above all when it has just joined.
        /// </summary>
        public static bool HasArrived(Vector2 expected, Vector2 reported, float radius, float maxSpeed, float elapsed) =>
            IsFinite(reported) && Vector2.Distance(expected, reported) <= radius + Mathf.Max(0f, maxSpeed) * SpeedMargin * Mathf.Max(0f, elapsed);

        /// <summary>2D containment, false for NaN.</summary>
        public static bool IsInside(Bounds area, Vector2 p, float margin) =>
            p.x >= area.min.x - margin && p.x <= area.max.x + margin && p.y >= area.min.y - margin && p.y <= area.max.y + margin;

        public static bool IsFinite(Vector2 v) =>
            !float.IsNaN(v.x) && !float.IsInfinity(v.x) && !float.IsNaN(v.y) && !float.IsInfinity(v.y);
    }
}
