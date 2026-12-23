using System;
using System.Collections.Generic;
using UnityEngine;

namespace Breachline.Player
{
    /// <summary>Walkable cells of a map, and the shortest way to a point. Pure logic: the walls come from a function.</summary>
    public sealed class BotGrid
    {
        private const int MaxFields = 16;
        private readonly bool[] _free;
        private readonly int _width, _height;
        private readonly float _cell;
        private readonly Vector2 _origin;
        private readonly Dictionary<int, float[]> _fields = new Dictionary<int, float[]>();

        public BotGrid(Vector2 halfSize, float cell, Func<Vector2, bool> isFree)
        {
            _cell = cell;
            _origin = -halfSize;
            _width = Mathf.CeilToInt(halfSize.x * 2f / cell) + 1;
            _height = Mathf.CeilToInt(halfSize.y * 2f / cell) + 1;
            _free = new bool[_width * _height];
            for (int i = 0; i < _free.Length; i++) _free[i] = isFree(Center(i));
        }

        private Vector2 Center(int i) => _origin + new Vector2(i % _width, i / _width) * _cell;

        /// <summary>Free cell nearest to a point (up to 3 cells away), or -1.</summary>
        private int CellAt(Vector2 p)
        {
            int x = Mathf.RoundToInt((p.x - _origin.x) / _cell), y = Mathf.RoundToInt((p.y - _origin.y) / _cell), best = -1;
            float bestDistance = float.MaxValue;
            for (int dy = -3; dy <= 3; dy++)
                for (int dx = -3; dx <= 3; dx++)
                {
                    int cx = x + dx, cy = y + dy;
                    if (cx < 0 || cy < 0 || cx >= _width || cy >= _height || !_free[cy * _width + cx]) continue;
                    float d = (Center(cy * _width + cx) - p).sqrMagnitude;
                    if (d < bestDistance) { bestDistance = d; best = cy * _width + cx; }
                }
            return best;
        }

        /// <summary>Next points on the shortest way (at most count), nearest first; false when there is no way.</summary>
        public bool TryPath(Vector2 from, Vector2 to, int count, List<Vector2> path)
        {
            path.Clear();
            int start = CellAt(from), goal = CellAt(to);
            if (start < 0 || goal < 0) return false;
            float[] field = FieldTo(goal);
            if (float.IsPositiveInfinity(field[start])) return false;
            for (int cell = start; path.Count < count && cell != goal;)
            {
                int next = cell;
                for (int n = 0; n < 8; n++)
                {
                    int other = Neighbour(cell, n);
                    if (other >= 0 && field[other] + Step(n) <= field[cell] + 0.001f && (next == cell || field[other] < field[next])) next = other;
                }
                if (next == cell) break;
                cell = next;
                path.Add(Center(cell));
            }
            return true;
        }

        private static float Step(int n) => n < 4 ? 1f : 1.4142f;

        /// <summary>0-3 straight, 4-7 diagonal (never through the corner of a wall); -1 when blocked.</summary>
        private int Neighbour(int cell, int n)
        {
            int dx = n == 0 || n == 4 || n == 5 ? 1 : n == 1 || n == 6 || n == 7 ? -1 : 0;
            int dy = n == 2 || n == 4 || n == 6 ? 1 : n == 3 || n == 5 || n == 7 ? -1 : 0;
            int x = cell % _width + dx, y = cell / _width + dy;
            if (x < 0 || y < 0 || x >= _width || y >= _height || !_free[y * _width + x]) return -1;
            if (n >= 4 && (!_free[cell + dx] || !_free[cell + dy * _width])) return -1;
            return y * _width + x;
        }

        private float[] FieldTo(int goal)
        {
            if (_fields.TryGetValue(goal, out float[] field)) return field;
            if (_fields.Count >= MaxFields) _fields.Clear();
            field = new float[_free.Length];
            for (int i = 0; i < field.Length; i++) field[i] = float.PositiveInfinity;
            field[goal] = 0f;
            var queue = new Queue<int>();
            queue.Enqueue(goal);
            while (queue.Count > 0)
            {
                int cell = queue.Dequeue();
                for (int n = 0; n < 8; n++)
                {
                    int other = Neighbour(cell, n);
                    float length = field[cell] + Step(n);
                    if (other < 0 || field[other] <= length + 0.0005f) continue;
                    field[other] = length;
                    queue.Enqueue(other);
                }
            }
            return _fields[goal] = field;
        }
    }

    /// <summary>Way around the walls for the bots.</summary>
    public static class BotNav
    {
        private const float Cell = 0.75f, BodyRadius = 0.42f;
        private static readonly List<Vector2> Path = new List<Vector2>();
        private static BotGrid _grid;
        private static int _builtFor = -1;

        /// <summary>Direction to walk now to reach a point; false when no way is known (house with floors).</summary>
        public static bool TryDirection(Vector2 from, Vector2 to, int obstacleMask, int round, out Vector2 direction)
        {
            direction = to - from;
            if (Game.ArenaLayout.SelectedMap == 1 || Game.ArenaLayout.HalfExtents == null) return false;
            int key = round * 10 + Game.ArenaLayout.AppliedFor;
            if (_grid == null || key != _builtFor)
            {
                _builtFor = key;
                _grid = new BotGrid(Game.ArenaLayout.HalfExtents.Value, Cell, p => Physics2D.OverlapCircle(p, BodyRadius, obstacleMask) == null);
            }
            if (Clear(from, to, obstacleMask)) return true;
            if (!_grid.TryPath(from, to, 14, Path)) return false;
            // Farthest point of the way that can be reached in a straight line
            for (int i = Path.Count - 1; i >= 0; i--)
            {
                if (i > 0 && !Clear(from, Path[i], obstacleMask)) continue;
                direction = Path[i] - from;
                return direction.sqrMagnitude > 0.01f;
            }
            return false;
        }

        private static bool Clear(Vector2 from, Vector2 to, int mask) =>
            Physics2D.CircleCast(from, BodyRadius, to - from, (to - from).magnitude, mask).collider == null;
    }
}
