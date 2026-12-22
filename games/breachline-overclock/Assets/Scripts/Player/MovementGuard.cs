using UnityEngine;

namespace Breachline.Player
{
    /// <summary>
    /// Server-side speed check for an owner-authoritative player. A follower walks toward the reported
    /// position at the fastest legal speed: an honest player never gets far ahead of it, a teleport or a
    /// speed hack does. Working on net displacement (not path length) keeps leaning, dashes and late
    /// packets legal, while the sustained speed stays capped. Pure logic, no Unity objects.
    /// </summary>
    public sealed class MovementGuard
    {
        /// <summary>Tolerance on the sustained speed (rounding, speed changes known late by the server).</summary>
        public const float SpeedMargin = 1.15f;
        /// <summary>Largest lead over the follower: a dash (2 u), a lean (0.8 u) and about 0.1 s of jitter.</summary>
        public const float MaxLead = 3f;
        /// <summary>Below this lead the reported position is trusted and becomes the correction target.</summary>
        public const float TrustedLead = 0.5f;

        private Vector2 _follower;

        public Vector2 LastValid { get; private set; }

        public void Reset(Vector2 position)
        {
            _follower = position;
            LastValid = position;
        }

        /// <summary>Returns false when the reported position cannot be reached legally.</summary>
        public bool Step(Vector2 reported, float maxSpeed, float deltaTime)
        {
            if (!IsFinite(reported)) return false;
            _follower = Vector2.MoveTowards(_follower, reported, Mathf.Max(0f, maxSpeed) * SpeedMargin * Mathf.Max(0f, deltaTime));
            float lead = Vector2.Distance(_follower, reported);
            if (lead > MaxLead) return false;
            if (lead <= TrustedLead) LastValid = reported;
            return true;
        }

        /// <summary>2D containment, false for NaN.</summary>
        public static bool IsInside(Bounds area, Vector2 p, float margin) =>
            p.x >= area.min.x - margin && p.x <= area.max.x + margin && p.y >= area.min.y - margin && p.y <= area.max.y + margin;

        public static bool IsFinite(Vector2 v) =>
            !float.IsNaN(v.x) && !float.IsInfinity(v.x) && !float.IsNaN(v.y) && !float.IsInfinity(v.y);
    }
}
