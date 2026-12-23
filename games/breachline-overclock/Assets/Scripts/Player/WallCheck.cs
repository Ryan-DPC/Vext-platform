using UnityEngine;

namespace Breachline.Player
{
    /// <summary>Server: tells whether a player could walk between two reported positions without crossing a wall.</summary>
    public static class WallCheck
    {
        /// <summary>
        /// After late packets the straight line can cut a corner that the player went around. Going around the
        /// obstacle is accepted when it is at most this much longer: real crossings, away from the ends, are not.
        /// </summary>
        public const float MaxDetour = 1f;
        private const float CornerGap = 0.05f;

        public static bool CanWalk(Vector2 from, Vector2 to, int obstacles)
        {
            var hit = Physics2D.Linecast(from, to, obstacles).collider;
            if (hit == null) return true;
            // The map was rebuilt over the player: only its next position can be judged
            if (Physics2D.OverlapPoint(from, obstacles) != null) return true;
            if (Physics2D.OverlapPoint(to, obstacles) != null) return false;

            float longest = Vector2.Distance(from, to) + MaxDetour;
            var bounds = hit.bounds;
            for (int i = 0; i < 4; i++)
            {
                Vector2 first = Corner(bounds, i);
                if (IsClear(from, first, obstacles) && IsClear(first, to, obstacles)
                    && Vector2.Distance(from, first) + Vector2.Distance(first, to) <= longest) return true;
                foreach (int next in new[] { (i + 1) % 4, (i + 3) % 4 })
                {
                    Vector2 second = Corner(bounds, next);
                    if (Vector2.Distance(from, first) + Vector2.Distance(first, second) + Vector2.Distance(second, to) <= longest
                        && IsClear(from, first, obstacles) && IsClear(first, second, obstacles) && IsClear(second, to, obstacles)) return true;
                }
            }
            return false;
        }

        private static bool IsClear(Vector2 from, Vector2 to, int obstacles) => Physics2D.Linecast(from, to, obstacles).collider == null;

        private static Vector2 Corner(Bounds b, int index) => new Vector2(
            index == 0 || index == 3 ? b.min.x - CornerGap : b.max.x + CornerGap,
            index < 2 ? b.min.y - CornerGap : b.max.y + CornerGap);
    }
}
